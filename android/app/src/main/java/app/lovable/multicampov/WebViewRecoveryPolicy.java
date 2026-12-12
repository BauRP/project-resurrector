package app.lovable.multicampov;

/** Shared decision for native renderer events and watchdog recovery. */
final class WebViewRecoveryPolicy {
    private WebViewRecoveryPolicy() {}

    static boolean shouldPrompt(boolean foreground, long heartbeat, long now, long threshold) {
        return foreground && heartbeat > 0L && now >= heartbeat && now - heartbeat >= threshold;
    }
}
