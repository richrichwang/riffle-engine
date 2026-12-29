package pokerbots.player;

import java.util.*;
import pokerbots.engine.steveBrecher.HandEval;

/** The released 2017 player calls pbots_calc only on complete boards.
 * Implement its exact equity query for distinct explicit hand classes. */
public record Calculator(double equity) {
    static final String RANKS = "23456789TJQKA", SUITS = "cdhs";
    private static final Map<String, long[]> cache = new HashMap<>();

    static long bit(int rank, int suit) {
        if (rank < 0 || suit < 0) throw new IllegalArgumentException("Unknown card");
        return 1L << (16 * suit + rank);
    }
    static long parse(String cards) {
        long set = 0;
        for (int i = 0; i < cards.length(); i += 2)
            set |= bit(RANKS.indexOf(cards.charAt(i)), SUITS.indexOf(cards.charAt(i+1)));
        if (2 * Long.bitCount(set) != cards.length()) throw new IllegalArgumentException("Duplicate card");
        return set;
    }
    static long[] expand(String classes) {
        Set<Long> combos = new HashSet<>();
        for (String spec : classes.split(",")) {
            int a = RANKS.indexOf(spec.charAt(0)), b = RANKS.indexOf(spec.charAt(1));
            for (int s = 0; s < 4; s++) for (int t = 0; t < 4; t++) {
                if (a == b) {
                    if (s <= t) continue;
                } else if ((s == t) != (spec.charAt(2) == 's')) continue;
                combos.add(bit(a,s) | bit(b,t));
            }
        }
        return combos.stream().mapToLong(Long::longValue).toArray();
    }
    static Calculator calc(String query, String board, String dead, int unused) {
        if (board.length() != 10 || query.charAt(4) != ':')
            throw new IllegalArgumentException("Expected explicit hand and complete board");
        long blocked = parse(board + query.substring(0,4) + dead);
        long shared = parse(board);
        int rank = HandEval.hand7Eval(shared | parse(query.substring(0,4)));
        int n = 0, halfPots = 0;
        for (long other : cache.computeIfAbsent(query.substring(5), Calculator::expand)) {
            if ((other & blocked) != 0) continue;
            n++;
            halfPots += 1 + Integer.compare(rank, HandEval.hand7Eval(shared | other));
        }
        if (n == 0) throw new IllegalArgumentException("No legal holdings");
        return new Calculator(halfPots / (2.0*n));
    }
    List<Double> getEv() { return List.of(equity, 1.0-equity); }

    public static void main(String[] args) {
        if (expand("22,AKs,AKo").length != 22
                || calc("AdAh:KK","2h3d5h8s9s","",0).equity != 1
                || calc("KdKh:AA","2h3d5h8s9s","",0).equity != 0
                || calc("5d4s:KK","AcKcQcJcTc","Kh",0).equity != 0.5
                || calc("KdKh:AA,QQ","2h3d5h8s9s","Ah",0).equity != 2.0/3)
            throw new AssertionError("River range expansion or card removal failed");
    }
}

// Keep Player.java unchanged. Give its Math.random calls a reproducible
// java.util.Random stream and forward every arithmetic call to java.lang.Math.
class Math {
    private static final Random stream = new Random(Long.getLong("player.seed"));
    static double random() { return stream.nextDouble(); }
    static int abs(int x) { return java.lang.Math.abs(x); }
    static int max(int x,int y) { return java.lang.Math.max(x,y); }
    static long round(double x) { return java.lang.Math.round(x); }
    static double floor(double x) { return java.lang.Math.floor(x); }
    static double ceil(double x) { return java.lang.Math.ceil(x); }
}
