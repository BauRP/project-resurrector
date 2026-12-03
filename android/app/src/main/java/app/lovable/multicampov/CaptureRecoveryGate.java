package app.lovable.multicampov;

/**
 * Main-thread-only gate for exactly one explicit foreground capture command.
 * Pure Java so the same production state machine can be exercised without
 * an Android device, camera, or a simulated MediaRecorder.
 */
final class CaptureRecoveryGate<T> {
    private T pending;
    private boolean completed;
    private boolean cancelled;

    boolean canOffer() {
        return !completed && !cancelled && pending == null;
    }

    boolean offer(T command) {
        if (command == null || !canOffer()) return false;
        pending = command;
        return true;
    }

    void cancel() {
        cancelled = true;
        pending = null;
    }

    boolean isCancelled() { return cancelled; }

    T complete(boolean recovered) {
        if (completed) return null;
        completed = true;
        if (!recovered) cancel();
        T command = pending;
        pending = null;
        return cancelled ? null : command;
    }
}
