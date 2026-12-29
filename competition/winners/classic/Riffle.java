import java.util.*;
import pokerbots.engine.Card;
import pokerbots.engine.steveBrecher.HandEval;

/** Discard Hold'em adaptation of Riffle's competition player.
 * Receives only the ordinary packets available to one player. */
final class Riffle implements Duel.Agent {
    private static final boolean LEGACY = Boolean.getBoolean("riffle.legacy");
    private final SplittableRandom rng;
    private final String[] hole = new String[2];
    private long dead;
    private int pip, otherPip, previousDraw, turnDraw;
    private double pressure;
    private boolean button;
    private int bets = 6, streets = 15;
    private static final long[] cards = new long[52];
    static {
        for (int i=0;i<52;i++) cards[i] = 1L << ((i%4)*16 + i/4);
    }
    Riffle(long seed) { rng = new SplittableRandom(seed); }
    static long bit(String card) {
        Card c = new Card(card);
        return 1L << ((c.getSuit()-1)*16 + c.getRank()-2);
    }
    private long draw(long blocked) {
        long card;
        do { card = cards[rng.nextInt(52)]; } while ((blocked & card) != 0);
        return card;
    }
    private static int share(int hero, int other) { return 1 + Integer.compare(hero,other); }

    // Compare holding with both replacements on identical sampled outcomes.
    // No draws from the opponent or the unexposed board are observed.
    private String discard(long board, int street) {
        long a=bit(hole[0]), b=bit(hole[1]), blocked=dead|a|b|board;
        int[] payoff = new int[3];
        for (int j=0;j<1536;j++) {
            long x=draw(blocked), y=draw(blocked|x), replacement=draw(blocked|x|y);
            long river=board;
            for (int k=street;k<5;k++) river |= draw(blocked|x|y|replacement|river);
            int peer=HandEval.hand7Eval(river|x|y);
            payoff[0]+=share(HandEval.hand7Eval(river|a|b),peer);
            payoff[1]+=share(HandEval.hand7Eval(river|replacement|b),peer);
            payoff[2]+=share(HandEval.hand7Eval(river|a|replacement),peer);
        }
        int best=payoff[1]>payoff[2]?1:2;
        return payoff[best]>payoff[0] ? "DISCARD:"+hole[best-1] : "CHECK";
    }

    // As in Riffle's 2026 competition policy, weight each possible opponent
    // holding by made-hand percentile before sampling future board cards.
    private final long[] sorted = new long[1326];
    private double estimate(long board, int street) {
        long own=bit(hole[0])|bit(hole[1]), blocked=dead|board|own;
        int n=0;
        for (int i=0;i<52;i++) if ((cards[i]&blocked)==0)
            for (int j=0;j<i;j++) if ((cards[j]&blocked)==0) {
                long hand=board|cards[i]|cards[j];
                int score=street==5?HandEval.hand7Eval(hand):
                        street==4?HandEval.hand6Eval(hand):HandEval.hand5Eval(hand);
                sorted[n++]=((long)score<<12)|(i*52+j);
            }
        Arrays.sort(sorted,0,n);
        double total=0, ev=0;
        // Standing pat conveys public information. Its importance fades as new
        // cards arrive. A replacement reveals no rank and dilutes earlier evidence.
        double prior=previousDraw<0?.32:.09;
        if (street>=4) prior=turnDraw<0?.42:prior*.54;
        if (street==5) prior*=.77;
        double bias=prior+pressure;
        for (int i=0,end;i<n;i=end) {
            end=i+1;
            while (end<n && (sorted[i]>>12)==(sorted[end]>>12)) end++;
            double q=(i+end)*.5/n;
            double weight=.10+Math.exp(bias*7*(q-.85));
            for (int k=i;k<end;k++) {
                int key=(int)(sorted[k]&4095);
                long peer=cards[key/52]|cards[key%52], runout=board;
                for(int m=street;m<5;m++) runout|=draw(blocked|peer|runout);
                total+=weight;
                ev+=weight*share(HandEval.hand7Eval(own|runout),HandEval.hand7Eval(peer|runout));
            }
        }
        return ev/(2*total);
    }

    private void history(String token, int street) {
        String[] part=token.split(":");
        boolean own=part[part.length-1].equals("Riffle");
        switch(part[0]) {
            case "DEAL" -> {
                pip=otherPip=0; pressure*=.65; streets++;
                if (street==3) previousDraw=0;
                if (street==4) turnDraw=0;
            }
            case "POST","BET","RAISE" -> {
                if (own) pip=Integer.parseInt(part[1]);
                else {
                    otherPip=Integer.parseInt(part[1]);
                    if (street>0 && !part[0].equals("POST")) bets++;
                }
            }
            case "CALL" -> pip=otherPip=Math.max(pip,otherPip);
            case "DISCARD" -> {
                if(own) {
                    dead|=bit(part[1]);
                    int index=hole[0].equals(part[1])?0:1;
                    if(!hole[index].equals(part[1])) throw new IllegalStateException(token);
                    hole[index]=part[2];
                } else if (street==3) previousDraw=1;
                else if (street==4) turnDraw=1;
            }
            case "CHECK" -> {
                if (!own && street==3 && previousDraw==0) previousDraw=-1;
                if (!own && street==4 && turnDraw==0) turnDraw=-1;
            }
        }
    }

    private String wager(String bounds, int pot, int due, double frac) {
        String[] parts=bounds.split(":");
        int target = otherPip+(int)Math.round(frac*(pot+due));
        return parts[0]+":"+Math.max(Integer.parseInt(parts[1]),Math.min(target,Integer.parseInt(parts[2])));
    }

    public String packet(String line) {
        String[] fields=line.split(" ");
        if (fields[0].equals("NEWHAND")) {
            hole[0]=fields[3];hole[1]=fields[4];
            button=Boolean.parseBoolean(fields[2]);
            pip=otherPip=previousDraw=turnDraw=0;
            dead=0;pressure=0;
        }
        if (!fields[0].equals("GETACTION")) return null;
        int pot=Integer.parseInt(fields[1]), street=Integer.parseInt(fields[2]);
        int i=3;
        long board=0;
        for (int k=0;k<street;k++) board|=bit(fields[i++]);
        int count=Integer.parseInt(fields[i++]);
        for (int k=0;k<count;k++) history(fields[i++],street);
        int num=Integer.parseInt(fields[i++]);
        String bounds=null;
        boolean check=false, choosing=false;
        for (int k=0;k<num;k++) {
            String a=fields[i++];
            if (a.equals("CHECK")) check=true;
            if (a.startsWith("DISCARD:")) choosing=true;
            if (a.startsWith("BET:") || a.startsWith("RAISE:")) bounds=a;
        }
        if (choosing) return discard(board,street);
        int due=Math.max(0,otherPip-pip);
        double odds=(double)due/(pot+due);
        if (street==0) {
            int a=new Card(hole[0]).getRank(), b=new Card(hole[1]).getRank();
            int high=Math.max(a,b),low=Math.min(a,b);
            // Keeping one high card through both draws has considerable value.
            double score=(high+.37*low+(a==b?2.6:0)+(hole[0].charAt(1)==hole[1].charAt(1)?.6:0));
            pressure=otherPip>8?.38:otherPip>2?.17:0;
            if (bounds!=null && score>(pot<6?(button?11.4:14.8):pot<22?18.4:20.7))
                return wager(bounds,pot,due,pot<6?.9:.84);
            if (!check && score<(due<2?6.5:due<8?11.8:due<24?15.8:due<65?17.8:19.3))
                return "FOLD";
        } else {
            if (due>0) pressure=Math.min(1.3,pressure*.7+((double)due/pot)*(1.7-Math.min(.85,(double)bets/streets)));
            // A river commitment can be very expensive even when the pot
            // is already so large that due/pot looks routine. Tilt toward
            // stronger holdings smoothly above 10% of the starting stack.
            if (!LEGACY && street==5 && due>20) pressure+=Math.log(due/20.0);
            double eq=estimate(board,street);
            if(bounds!=null && eq>(due>0?.81:.63)+(pip>0?.06:0))
                return wager(bounds,pot,due,eq>.945?1.45:eq>.80?.86:.56);
            if (!check && eq<odds+(street==5?0:.045)+(due>=45?.06:0)) return "FOLD";
        }
        return check?"CHECK":"CALL";
    }
}
