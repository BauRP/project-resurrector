package app.lovable.multicampov;

import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicInteger;

public final class BoundedInstrumentationTaskHostTest {
    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    public static void main(String[] args) throws Exception {
        AtomicInteger calls = new AtomicInteger();
        BoundedInstrumentationTask.run(task -> { task.run(); return true; }, task -> {},
            calls::incrementAndGet, 1000);
        check(calls.get() == 1, "successful dispatch");

        AssertionError original = new AssertionError("original assertion");
        try {
            BoundedInstrumentationTask.run(task -> { task.run(); return true; }, task -> {},
                () -> { throw original; }, 1000);
            throw new IllegalStateException("assertion hidden");
        } catch (AssertionError actual) {
            check(actual == original, "preserve original assertion");
        }

        AtomicReference<Runnable> pending = new AtomicReference<>();
        AtomicReference<Runnable> removed = new AtomicReference<>();
        try {
            BoundedInstrumentationTask.run(task -> { pending.set(task); return true; }, removed::set,
                calls::incrementAndGet, 10);
            throw new AssertionError("timeout expected");
        } catch (TimeoutException expected) {
            check(removed.get() == pending.get(), "remove exact queued task");
            pending.get().run();
            check(calls.get() == 1, "cancelled late task cannot run");
        }

        try {
            BoundedInstrumentationTask.run(task -> false, task -> {},
                calls::incrementAndGet, 1000);
            throw new AssertionError("rejection expected");
        } catch (IllegalStateException expected) {
            check(calls.get() == 1, "rejected task cannot run");
        }
        System.out.println("BoundedInstrumentationTask: four scenarios passed");
    }
}
