// Adapter between scripts/peers2-run.py and b-inary/postflop-solver.
//
// One game per process. The request is read from standard input, one field
// per line (see `Request::read`). The betting tree is not built from bet-size
// options: it starts as the bare check and call skeleton and every bet and
// raise of Riffle's tree is added with `ActionTree::add_line`, in chips. The
// solver's own rules decide whether each amount is legal; a line it refuses
// ends the run with an error, so nothing is approximated.
//
// Output: one JSON object on standard output. With `tree` set the whole
// abstract betting tree is listed in it for the audit. With an export file
// the average strategy at every requested decision is written in binary.
//
// The clock starts at the top of `main` and stops when the last update ends:
// clock = setup + training. Scoring and export come after it.
use postflop_solver::*;
use std::fs::File;
use std::io::{self, BufRead, BufWriter, Write};
use std::time::Instant;

struct Request {
    board: Vec<Card>,
    pot: i32,
    stack: i32,
    iterations: u32,
    budget_ms: f64,
    threads: usize,
    compress: bool,
    want_tree: bool,
    hold: f64,
    check_every: u32,
    target: f64,
    export: String,
    hands: [Vec<((Card, Card), f32)>; 2],
    lines: Vec<Vec<String>>,
    states: Vec<Vec<String>>,
}

fn fail(message: &str) -> ! {
    eprintln!("peers2-pfs: {message}");
    std::process::exit(2);
}

impl Request {
    fn read() -> Self {
        let stdin = io::stdin();
        let mut input = stdin.lock().lines().map(|l| l.unwrap_or_else(|_| fail("unreadable input")));
        let mut next = |what: &str| input.next().unwrap_or_else(|| fail(&format!("missing {what}")));
        let card = |s: &str| card_from_str(s).unwrap_or_else(|e| fail(&format!("card {s}: {e}")));
        let board: Vec<Card> = next("board").split_whitespace().map(card).collect();
        let numbers: Vec<f64> = next("numbers")
            .split_whitespace()
            .map(|x| x.parse().unwrap_or_else(|_| fail("bad number")))
            .collect();
        if numbers.len() < 8 || numbers.len() > 10 {
            fail("expected: pot stack iterations budgetMs threads compress tree hold [checkEvery [target]]");
        }
        let export = next("export path");
        // Range texts and a tree file: read by the TexasSolver driver, which shares this request layout. Not used here.
        for what in ["oop range", "ip range", "tree file"] {
            next(what);
        }
        let mut hands: [Vec<((Card, Card), f32)>; 2] = [Vec::new(), Vec::new()];
        for seat in hands.iter_mut() {
            let count: usize = next("hand count").trim().parse().unwrap_or_else(|_| fail("bad hand count"));
            for _ in 0..count {
                let row = next("hand");
                let mut parts = row.split_whitespace();
                let name = parts.next().unwrap_or_else(|| fail("empty hand"));
                let weight: f32 = parts.next().and_then(|w| w.parse().ok()).unwrap_or_else(|| fail("bad weight"));
                if name.len() != 4 {
                    fail("hand must be four characters");
                }
                seat.push(((card(&name[..2]), card(&name[2..])), weight));
            }
        }
        let mut list = |what: &str| -> Vec<Vec<String>> {
            let count: usize = next(what).trim().parse().unwrap_or_else(|_| fail("bad count"));
            (0..count)
                .map(|_| next(what).split(',').filter(|t| !t.is_empty()).map(|t| t.to_string()).collect())
                .collect()
        };
        let lines = list("lines");
        let states = list("states");
        Request {
            board,
            pot: numbers[0] as i32,
            stack: numbers[1] as i32,
            iterations: numbers[2] as u32,
            budget_ms: numbers[3],
            threads: numbers[4] as usize,
            compress: numbers[5] != 0.0,
            want_tree: numbers[6] != 0.0,
            hold: numbers[7],
            check_every: numbers.get(8).copied().unwrap_or(0.0) as u32,
            target: numbers.get(9).copied().unwrap_or(0.0),
            export,
            hands,
            lines,
            states,
        }
    }
}

/// "bet 48" and "raise to 120" as the solver's actions. Amounts are chips put in on this street.
fn wager(label: &str) -> Option<Action> {
    if let Some(x) = label.strip_prefix("bet ") {
        return x.parse().ok().map(Action::Bet);
    }
    if let Some(x) = label.strip_prefix("raise to ") {
        return x.parse().ok().map(Action::Raise);
    }
    None
}

/// The solver's action in Riffle's words. An all-in is a bet or a raise there.
fn label(action: Action, facing: bool) -> String {
    match action {
        Action::Fold => "fold".to_string(),
        Action::Check => "check".to_string(),
        Action::Call => "call".to_string(),
        Action::Bet(x) => format!("bet {x}"),
        Action::Raise(x) => format!("raise to {x}"),
        Action::AllIn(x) => format!("{} {x}", if facing { "raise to" } else { "bet" }),
        other => fail(&format!("unexpected action {other:?}")),
    }
}

fn labels(actions: &[Action]) -> Vec<String> {
    let facing = actions.contains(&Action::Fold);
    actions.iter().map(|&a| label(a, facing)).collect()
}

/// Follows a line of Riffle labels through the action tree, which has no cards in it.
fn find(tree: &ActionTree, token: &str) -> Action {
    let actions = tree.available_actions();
    let names = labels(actions);
    match names.iter().position(|n| n == token) {
        Some(i) => actions[i],
        None => fail(&format!("line needs `{token}` where the tree has {names:?}")),
    }
}

fn build_tree(request: &Request) -> ActionTree {
    let initial_state = match request.board.len() {
        3 => BoardState::Flop,
        4 => BoardState::Turn,
        _ => fail("expected a flop or a turn"),
    };
    // No bet sizes and every threshold off: the tree is check and call only until lines are added.
    let config = TreeConfig {
        initial_state,
        starting_pot: request.pot,
        effective_stack: request.stack,
        rake_rate: 0.0,
        rake_cap: 0.0,
        flop_bet_sizes: Default::default(),
        turn_bet_sizes: Default::default(),
        river_bet_sizes: Default::default(),
        turn_donk_sizes: None,
        river_donk_sizes: None,
        add_allin_threshold: 0.0,
        force_allin_threshold: 0.0,
        merging_threshold: 0.0,
    };
    let mut tree = ActionTree::new(config).unwrap_or_else(|e| fail(&e));
    for line in &request.lines {
        let (last, before) = line.split_last().unwrap_or_else(|| fail("empty line"));
        tree.back_to_root();
        let mut actions = Vec::with_capacity(line.len());
        for token in before {
            let action = find(&tree, token);
            tree.play(action).unwrap_or_else(|e| fail(&e));
            actions.push(action);
        }
        actions.push(wager(last).unwrap_or_else(|| fail(&format!("line must end in a bet or raise: {last}"))));
        tree.add_line(&actions).unwrap_or_else(|e| fail(&format!("add_line {line:?}: {e}")));
    }
    tree.back_to_root();
    if !tree.invalid_terminals().is_empty() || !tree.removed_lines().is_empty() {
        fail("tree has invalid terminals or removed lines");
    }
    if tree.added_lines().len() != request.lines.len() {
        fail("added line count differs");
    }
    tree
}

/// Every node of the abstract tree as text, cards left out: one line per decision
/// ("path|player|actions|oop ip") and per end ("path|fold P|oop ip" or "path|showdown|oop ip").
/// Streets are separated by "/" in the path. Chips are totals put in since the start.
fn list_tree(game: &mut PostFlopGame, path: &mut Vec<String>, history: &mut Vec<usize>, out: &mut Vec<String>, uniform: &mut bool) {
    let bets = game.total_bet_amount();
    let chips = format!("{} {}", bets[0], bets[1]);
    let text = path.join(",");
    if game.is_terminal_node() {
        let kind = if bets[0] != bets[1] {
            format!("fold {}", if bets[0] < bets[1] { 0 } else { 1 })
        } else {
            "showdown".to_string()
        };
        out.push(format!("{text}|{kind}|{chips}"));
        return;
    }
    if game.is_chance_node() {
        let card = game.possible_cards().trailing_zeros() as usize;
        path.push("/".to_string());
        history.push(card);
        game.apply_history(history);
        list_tree(game, path, history, out, uniform);
        history.pop();
        path.pop();
        game.apply_history(history);
        return;
    }
    let actions = game.available_actions();
    let names = labels(&actions);
    out.push(format!("{text}|{}|{}|{chips}", game.current_player(), names.join(",")));
    // Is the average strategy here still "every action equally often"? Hands that hold a board card have no strategy.
    let board = game.current_board().iter().fold(0u64, |m, &c| m | (1u64 << c));
    let cards = game.private_cards(game.current_player()).to_vec();
    let strategy = game.strategy();
    let share = 1.0 / actions.len() as f32;
    for (j, &(a, b)) in cards.iter().enumerate() {
        if board & ((1u64 << a) | (1u64 << b)) == 0 {
            for i in 0..actions.len() {
                if (strategy[i * cards.len() + j] - share).abs() > 1e-6 {
                    *uniform = false;
                }
            }
        }
    }
    for (i, name) in names.iter().enumerate() {
        path.push(name.clone());
        history.push(i);
        game.apply_history(history);
        list_tree(game, path, history, out, uniform);
        history.pop();
        path.pop();
    }
    game.apply_history(history);
}

fn json_list(values: &[String]) -> String {
    format!("[{}]", values.iter().map(|v| format!("\"{v}\"")).collect::<Vec<_>>().join(","))
}

fn peak_kib() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("VmHWM:"))
                .and_then(|l| l.split_whitespace().nth(1).and_then(|x| x.parse().ok()))
        })
        .unwrap_or(0)
}

fn main() {
    let start = Instant::now();
    let ms = |t: Instant| t.duration_since(start).as_secs_f64() * 1000.0;
    let request = Request::read();
    rayon::ThreadPoolBuilder::new()
        .num_threads(request.threads)
        .build_global()
        .unwrap_or_else(|e| fail(&e.to_string()));

    let mut range = [Range::default(), Range::default()];
    for (seat, hands) in request.hands.iter().enumerate() {
        let cards: Vec<(Card, Card)> = hands.iter().map(|h| h.0).collect();
        let weights: Vec<f32> = hands.iter().map(|h| h.1).collect();
        range[seat] = Range::from_hands_weights(&cards, &weights).unwrap_or_else(|e| fail(&e));
    }
    let mut flop = [request.board[0], request.board[1], request.board[2]];
    flop.sort_unstable();
    let card_config = CardConfig {
        range,
        flop,
        turn: if request.board.len() == 4 { request.board[3] } else { NOT_DEALT },
        river: NOT_DEALT,
    };
    let tree = build_tree(&request);
    let mut game = PostFlopGame::with_config(card_config, tree).unwrap_or_else(|e| fail(&e));
    let (plain, packed) = game.memory_usage();
    game.allocate_memory(request.compress);
    let setup = ms(Instant::now());

    // Fixed work: exactly `iterations` updates. Timed: another update starts only if, at the
    // pace of the slowest update so far, it would end inside the budget; always at least one.
    //
    // Timed, with `hold` above 1: this solver empties its average strategy at update 4^k (see
    // `DiscountParams` in its solver.rs), so for a while after 16, 64, 256, ... updates the
    // average is worse than it was at that count. When the count reaches such a power P and the
    // budget left would not carry the run to hold * P updates at the pace so far, the run stops
    // there, at the best point of the stretch it has finished, instead of spending the rest of
    // the budget on the reset. A stop rule of this harness, in the solver's favour.
    //
    // With `check_every`: the solver's own practice (`solve` in its solver.rs checks every
    // tenth update) of computing the exploitability during the run. Every check is listed in
    // `trajectory` as [updates, clock, clock with checks, floor of seat 0, floor of seat 1,
    // exploitability]. `clock` leaves the time of the checks out; `checkMs` is their sum. With
    // a `target` in chips the run stops at the first check at or below it.
    let half = request.pot as f64 / 2.0;
    let mut done: u32 = 0;
    let (mut clock, mut slowest, mut checks) = (setup, 0.0f64, 0.0f64);
    let mut stop = "count";
    let mut trajectory: Vec<String> = Vec::new();
    loop {
        solve_step(&game, done);
        done += 1;
        let now = ms(Instant::now()) - checks;
        slowest = slowest.max(now - clock);
        clock = now;
        if request.check_every > 0 && done % request.check_every == 0 {
            let before = Instant::now();
            let best = compute_mes_ev(&game);
            checks += Instant::now().duration_since(before).as_secs_f64() * 1000.0;
            let exploitability = (best[0] as f64 + best[1] as f64) / 2.0;
            trajectory.push(format!(
                "[{done},{clock},{},{},{},{exploitability}]",
                clock + checks,
                half - best[1] as f64,
                half - best[0] as f64
            ));
            if request.target > 0.0 && exploitability <= request.target {
                stop = "target";
                break;
            }
        }
        if request.budget_ms <= 0.0 {
            if done >= request.iterations {
                break;
            }
            continue;
        }
        if !(clock + slowest < request.budget_ms) {
            stop = "budget";
            break;
        }
        if request.hold > 1.0 && done >= 16 && done.is_power_of_two() && done.trailing_zeros() % 2 == 0 {
            let pace = (clock - setup) / done as f64;
            let reachable = done as f64 + (request.budget_ms - clock) / pace;
            if reachable < request.hold * done as f64 {
                stop = "held before reset";
                break;
            }
        }
    }

    // The solver's own report. Its values leave out half the starting pot; put it back.
    let current = compute_current_ev(&game);
    let best = compute_mes_ev(&game);
    let exploitability = (best[0] as f64 + best[1] as f64) / 2.0;
    finalize(&mut game);
    let elapsed = ms(Instant::now());
    let peak = peak_kib();

    let mut out = Vec::new();
    out.push(format!("\"iterations\":{done},\"stop\":\"{stop}\""));
    out.push(format!("\"setup\":{setup},\"clock\":{clock},\"elapsed\":{elapsed},\"peakKiB\":{peak}"));
    out.push(format!("\"ev\":[{},{}]", half + current[0] as f64, half + current[1] as f64));
    out.push(format!("\"floorEV\":[{},{}]", half - best[1] as f64, half - best[0] as f64));
    out.push(format!("\"exploitability\":{exploitability}"));
    out.push(format!("\"threads\":{}", rayon::current_num_threads()));
    out.push(format!("\"memoryBytes\":{},\"compressed\":{}", if request.compress { packed } else { plain }, request.compress));
    out.push(format!("\"memoryPlain\":{plain},\"memoryPacked\":{packed}"));
    if request.check_every > 0 {
        out.push(format!("\"checkEvery\":{},\"checkMs\":{checks},\"trajectory\":[{}]", request.check_every, trajectory.join(",")));
    }
    out.push(format!("\"hands\":[{},{}]", game.private_cards(0).len(), game.private_cards(1).len()));

    if request.want_tree {
        let mut listing = Vec::new();
        game.back_to_root();
        let mut uniform = true;
        list_tree(&mut game, &mut Vec::new(), &mut Vec::new(), &mut listing, &mut uniform);
        out.push(format!("\"tree\":{},\"uniform\":{uniform}", json_list(&listing)));
        let mut ranges = Vec::new();
        for seat in 0..2 {
            let names = holes_to_strings(game.private_cards(seat)).unwrap_or_else(|e| fail(&e));
            let weights = game.initial_weights(seat);
            let rows: Vec<String> = names.iter().zip(weights).map(|(n, w)| format!("\"{n}\":{w}")).collect();
            ranges.push(format!("{{{}}}", rows.join(",")));
        }
        out.push(format!("\"ranges\":[{}]", ranges.join(",")));
    }

    if !request.export.is_empty() && request.export != "-" {
        let file = File::create(&request.export).unwrap_or_else(|e| fail(&e.to_string()));
        let mut w = BufWriter::with_capacity(1 << 20, file);
        let put = |w: &mut BufWriter<File>, bytes: &[u8]| w.write_all(bytes).unwrap_or_else(|e| fail(&e.to_string()));
        put(&mut w, b"PFS1");
        for seat in 0..2 {
            let cards = game.private_cards(seat);
            put(&mut w, &(cards.len() as u32).to_le_bytes());
            for &(a, b) in cards {
                put(&mut w, &[a, b]);
            }
        }
        put(&mut w, &(request.states.len() as u32).to_le_bytes());
        let (mut chance_nodes, mut rows) = (0u64, 0u64);
        for state in &request.states {
            game.back_to_root();
            for token in state {
                if game.is_terminal_node() {
                    fail(&format!("path runs past the end: {state:?}"));
                }
                if game.is_chance_node() {
                    let card = card_from_str(token).unwrap_or_else(|_| fail(&format!("expected a card, got `{token}` in {state:?}")));
                    // Exactly the cards not on the board may be dealt.
                    let dealt = game.current_board().iter().fold(0u64, |m, &c| m | (1u64 << c));
                    if game.possible_cards() != !dealt & ((1u64 << 52) - 1) {
                        fail("chance node does not deal exactly the unseen cards");
                    }
                    if dealt & (1u64 << card) != 0 {
                        fail("path deals a board card");
                    }
                    chance_nodes += 1;
                    game.play(card as usize);
                } else {
                    let names = labels(&game.available_actions());
                    match names.iter().position(|n| n == token) {
                        Some(i) => game.play(i),
                        None => fail(&format!("path needs `{token}` where the game has {names:?}: {state:?}")),
                    }
                }
            }
            if game.is_terminal_node() || game.is_chance_node() {
                fail(&format!("path does not end at a decision: {state:?}"));
            }
            let actions = game.available_actions();
            let facing = actions.contains(&Action::Fold);
            let player = game.current_player();
            let bets = game.total_bet_amount();
            put(&mut w, &[player as u8, actions.len() as u8, game.current_board().len() as u8, 0]);
            put(&mut w, &bets[0].to_le_bytes());
            put(&mut w, &bets[1].to_le_bytes());
            for &action in &actions {
                let (kind, amount) = match action {
                    Action::Fold => (0u8, 0i32),
                    Action::Check => (1, 0),
                    Action::Call => (2, 0),
                    Action::Bet(x) => (3, x),
                    Action::Raise(x) => (4, x),
                    Action::AllIn(x) => (if facing { 4 } else { 3 }, x),
                    other => fail(&format!("unexpected action {other:?}")),
                };
                put(&mut w, &[kind, 0, 0, 0]);
                put(&mut w, &amount.to_le_bytes());
            }
            let strategy = game.strategy();
            if strategy.len() != actions.len() * game.private_cards(player).len() {
                fail("strategy has the wrong length");
            }
            for value in &strategy {
                put(&mut w, &value.to_le_bytes());
            }
            rows += game.private_cards(player).len() as u64;
        }
        w.flush().unwrap_or_else(|e| fail(&e.to_string()));
        out.push(format!("\"exported\":{{\"decisions\":{},\"chanceNodes\":{chance_nodes},\"rows\":{rows}}}", request.states.len()));
    }
    println!("PEERS2 {{{}}}", out.join(","));
}
