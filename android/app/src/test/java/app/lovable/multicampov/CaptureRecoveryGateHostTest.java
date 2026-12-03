package app.lovable.multicampov;

/** Host-JVM executable test of the production command gate. */
public final class CaptureRecoveryGateHostTest {
    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    public static void main(String[] args) {
        CaptureRecoveryGate<String> gate = new CaptureRecoveryGate<>();
        check(gate.offer("start-original"), "accept one explicit request");
        check(!gate.offer("start-duplicate"), "no replacement of approved mode");
        check("start-original".equals(gate.complete(true)), "replay exact command");
        check(gate.complete(true) == null && !gate.canOffer(), "exactly once");

        gate = new CaptureRecoveryGate<>();
        check(gate.offer("preview"), "queue preview");
        gate.cancel();
        check(gate.complete(true) == null && gate.isCancelled(), "STOP revokes preview");
        check(!gate.offer("late-start"), "no resurrection after STOP");

        gate = new CaptureRecoveryGate<>();
        gate.cancel();
        check(!gate.offer("start-after-stop"), "STOP before pending start");
        check(gate.complete(true) == null, "no replay after early cancellation");

        gate = new CaptureRecoveryGate<>();
        check(gate.offer("record"), "queue recording");
        check(gate.complete(false) == null && gate.isCancelled(), "failed journal recovery must not open camera");
        check(gate.complete(true) == null && !gate.offer("retry"), "late callback cannot reopen failed instance");

        gate = new CaptureRecoveryGate<>();
        check(gate.complete(true) == null && !gate.isCancelled(), "no implicit start");
        check(!gate.canOffer(), "gate is closed after recovery; normal commands use service path");
        System.out.println("CaptureRecoveryGate: five lifecycle scenarios passed");
    }
}
