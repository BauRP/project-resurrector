package app.lovable.multicampov;

import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;
import java.util.function.Predicate;
import java.util.function.Consumer;

/** Bounded instrumentation-only dispatch. Never interrupt the Android UI thread. */
final class BoundedInstrumentationTask {
    private BoundedInstrumentationTask() {}

    static void run(Predicate<Runnable> post, Consumer<Runnable> remove,
                    Runnable task, long timeoutMs) throws Exception {
        FutureTask<Void> future = new FutureTask<>(task, null);
        if (!post.test(future)) throw new IllegalStateException("MAIN rejected instrumentation task");
        try {
            future.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException | InterruptedException failure) {
            future.cancel(false);
            remove.accept(future);
            throw failure;
        } catch (ExecutionException failure) {
            Throwable cause = failure.getCause();
            if (cause instanceof Error) throw (Error) cause;
            if (cause instanceof Exception) throw (Exception) cause;
            throw new AssertionError(cause);
        }
    }
}
