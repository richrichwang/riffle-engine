import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.security.MessageDigest;
import pokerbots.engine.*;
import pokerbots.engine.actions.*;
import pokerbots.engine.logging.TestHandLogger;
import pokerbots.engine.player.Player;
import pokerbots.engine.player.socketplayer.Parser;
import pokerbots.engine.player.socketplayer.comm.*;

// In-memory substitution for socket transport. Both players receive only
// the engine's perspective-specific wire packets, never references to Table.
class Duel extends Player {
    interface Agent {
        String packet(String line);
        default void finish() throws Exception {}
    }
    static final class Archive implements Agent {
        final BlockingQueue<String> input = new LinkedBlockingQueue<>(), output = new LinkedBlockingQueue<>();
        final Thread thread;
        Archive() {
            BufferedReader packets = new BufferedReader(Reader.nullReader()) {
                public String readLine() throws IOException {
                    try {
                        String line = input.take();
                        return line.isEmpty() ? null : line;
                    } catch (InterruptedException e) { throw new IOException(e); }
                }
            };
            PrintWriter replies = new PrintWriter(Writer.nullWriter()) {
                public void println(String action) { output.add(action); }
            };
            var player = new pokerbots.player.Player(replies, packets);
            thread = new Thread(player::run);
            thread.setDaemon(true);
            thread.start();
        }
        public String packet(String line) {
            input.add(line);
            if (!line.startsWith("GETACTION")) return null;
            try {
                String result = output.poll(5, TimeUnit.SECONDS);
                if (result == null) throw new IllegalStateException("Missing reply");
                return result;
            } catch (InterruptedException e) { throw new RuntimeException(e); }
        }
        public void finish() throws InterruptedException {
            input.add("");
            thread.join(5000);
            if (thread.isAlive() || !output.isEmpty()) throw new IllegalStateException("Unconsumed packets");
        }
    }
    static int missing, fallback;
    static class Trace extends PrintStream {
        Trace() { super(OutputStream.nullOutputStream()); }
        public void println(String line) {
            if (line.startsWith("ERROR: KEY ")) missing++;
            if (line.startsWith("ERROR: ATTEMPING")) fallback++;
            if (line.startsWith("ERROR READING")) throw new IllegalStateException(line);
        }
    }
    final Agent strategy;
    int decisions, hands, discards, rejected;
    Duel(String name, Parameters params, Agent agent) {
        super(name, params);
        strategy = agent;
    }
    String send(Packet p) {
        String line = p.toString();
        String reply = strategy.packet(line);
        if (Boolean.getBoolean("trace")) System.err.println(getPlayerName()+" "+line+" -> "+reply);
        return reply;
    }
    public void handleNewGame(Player other, int a, int b, int c) {
        send(new NewGame(getPlayerName(),other.getPlayerName(),a,b,c,parameters.timingRestriction));
    }
    public void handleNewHand(int n, boolean button, HoleCards cards, int other) {
        send(new NewHand(n,button,cards,bankroll,other,getTimeLeft()));
    }
    public Action getResponse(Board board, List<Action> recent, int pot, List<Action> legal) {
        String text = send(new ActionRequest(board,recent,pot,legal,getTimeLeft()));
        Action reply = Parser.stringToAction(text,this,null);
        if (reply == null) throw new IllegalStateException("No action");
        if (legal.stream().noneMatch(a -> reply.supportsCheckLegal(a) && reply.isLegal(a))) {
            rejected++;
            if (strategy instanceof Riffle) throw new IllegalStateException(text+" vs "+legal);
        }
        decisions++;
        if (reply instanceof Discard) discards++;
        return reply;
    }
    public void handleHandOver(Board board, List<Action> recent, int other) {
        if (bankroll+other != 0) throw new IllegalStateException("Non-zero-sum hand");
        send(new HandOver(board,recent,bankroll,other,getTimeLeft(),this));
        hands++;
    }
    public void loadKeyValues() {}
    public void getAndStoreKeyValues() {}

    public static void main(String[] args) throws Exception {
        long seed = Long.parseLong(args[0]);
        int seat = Integer.parseInt(args[1]);
        Parameters p = new Parameters();
        p.numHands = Integer.parseInt(args[2]);
        p.startingStack = 200;
        p.bb = 2;
        p.timingRestriction = 60;
        p.enforceTimingRestriction = false;
        p.displayIllegalActions = true;
        var decks = new ArrayList<pokerbots.engine.Card[]>();
        var random = new Random(seed);
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        for (int hand=0;hand<p.numHands;hand++) {
            var deck = new ArrayList<>(Deck.UNSHUFFLED_CARDS);
            if (deck.size()!=52) throw new IllegalStateException();
            Collections.shuffle(deck,random);
            pokerbots.engine.Card[] cards = deck.subList(0,Table.CARDS_PER_HAND).toArray(pokerbots.engine.Card[]::new);
            for (pokerbots.engine.Card c : cards) digest.update(c.toString().getBytes(java.nio.charset.StandardCharsets.US_ASCII));
            decks.add(cards);
        }
        var out = System.out;
        System.setOut(new Trace());
        var hero = new Duel("Riffle",p,new Riffle(seed ^ 1717333831L));
        var peer = new Duel("Fro116",p,new Archive());
        Table table = new Table(decks,seat==0?hero:peer,seat==0?peer:hero,p,new TestHandLogger());
        table.play(false);
        peer.strategy.finish();
        if (hero.getTimeLeft()<=0 || peer.getTimeLeft()<=0) throw new IllegalStateException("Timeout");
        if (hero.hands != p.numHands || peer.hands != p.numHands || hero.bankroll+peer.bankroll != 0)
            throw new IllegalStateException("Incomplete game");
        out.printf(Locale.ROOT,
            "{\"seed\":%d,\"seat\":%d,\"hands\":%d,\"chips\":%d,\"deals\":\"%s\","
            +"\"decisions\":[%d,%d],\"discards\":[%d,%d],\"rejected\":[%d,%d],"
            +"\"peerKeyMisses\":%d,\"peerFallbacks\":%d}%n",
            seed,seat,hero.hands,hero.bankroll,HexFormat.of().formatHex(digest.digest()),
            hero.decisions,peer.decisions,hero.discards,peer.discards,hero.rejected,peer.rejected,missing,fallback);
    }
}
