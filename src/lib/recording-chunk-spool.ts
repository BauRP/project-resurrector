import { bounded } from "./async";
import { RecordingIndexedChunks } from "./recording-indexed-chunks";

/**
 * OPFS-backed spool for WebView MediaRecorder dataavailable Blobs.
 *
 * When Chromium/Android WebView exposes the Origin Private File System,
 * append encoded bytes directly to a temporary app-private file. Keep only
 * the still-unwritten chunk in JS memory. Blob/File composition at stop does
 * not require loading every video byte into an ArrayBuffer.
 *
 * If OPFS is absent, spool individual Blob chunks in IndexedDB instead.
 * Older WebViews with no durable chunk storage retain the original in-memory
 * Blob workflow. Never certify bytes without a completed storage write.
 */
/** A no-disk WebView is allowed a bounded emergency RAM buffer. Its caller
 * must stop the encoder on pressure and salvage the already received data. */
export const MAX_UNSPOOLED_BYTES = 32 * 1024 * 1024;
export const RECORDING_COPY_BLOCK_BYTES = 4 * 1024 * 1024;

/** File.slice/new Blob([file]) may keep a live reference to a temporary
 * OPFS file. Materialize actual bytes before that file can be removed. */
async function detachedRecordingBlock(blob: Blob): Promise<Blob> {
  const bytes = await bounded(typeof blob.arrayBuffer === "function" ? blob.arrayBuffer() :
    new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error("Invalid recording bytes"));
      reader.onerror = () => reject(reader.error ?? new Error("Recording read failed"));
      reader.onabort = () => reject(new Error("Recording read aborted"));
      reader.readAsArrayBuffer(blob);
    }), 12000, "Recording byte copy");
  if (bytes.byteLength !== blob.size) throw new Error("Recording byte copy was truncated");
  return new Blob([bytes]);
}

export class RecordingChunkSpool {
  private readonly filename: string;
  private readonly id: string;
  private writer: FileSystemWritableFileStream | null = null;
  private handle: FileSystemFileHandle | null = null;
  private root: FileSystemDirectoryHandle | null = null;
  private init: Promise<void> | null = null;
  private tail: Promise<void> = Promise.resolve();
  private fallback: Blob[] = [];
  private confirmedBytes = 0;
  private opfsFailed = false;
  private indexed: RecordingIndexedChunks | null = null;
  private ownedPrefix: RecordingIndexedChunks | null = null;
  private indexedDisabled = false;
  private settled = false;
  private assembled: Promise<Blob> | null = null;
  private fallbackBytes = 0;
  private pressureReported = false;
  private pressureCallback: (() => void) | null = null;

  onMemoryPressure(callback: () => void): void { this.pressureCallback = callback; }
  private keepInMemory(chunk: Blob): void {
    this.fallback.push(chunk);
    this.fallbackBytes += chunk.size;
    if (!this.pressureReported && this.fallbackBytes >= MAX_UNSPOOLED_BYTES) {
      this.pressureReported = true;
      // A stop callback may throw on a destroyed OEM MediaRecorder. Never
      // treat that as a storage error or push the same chunk a second time.
      try { this.pressureCallback?.(); } catch { /* Retain original bytes. */ }
    }
  }

  constructor(id: string) {
    this.id = id;
    // The generated session identity is not user-controlled filename input.
    this.filename = "multicam-recording-" + id.replace(/[^a-zA-Z0-9_-]/g, "") + ".part";
  }

  private async initialize(): Promise<void> {
    if (this.opfsFailed || this.init) return this.init ?? Promise.resolve();
    this.init = (async () => {
      if (typeof navigator === "undefined" ||
          !navigator.storage || typeof navigator.storage.getDirectory !== "function") {
        this.opfsFailed = true;
        return;
      }
      try {
        this.root = await navigator.storage.getDirectory();
        this.handle = await this.root.getFileHandle(this.filename, { create: true });
        this.writer = await this.handle.createWritable();
      } catch {
        this.opfsFailed = true;
      }
    })();
    return this.init;
  }

  append(chunk: Blob): void {
    if (!chunk.size || this.settled) return;
    this.tail = this.tail.then(async () => {
      await this.initialize();
      if (this.opfsFailed || !this.writer) {
        if (!this.indexedDisabled) {
          this.indexed ??= new RecordingIndexedChunks(this.id);
          try {
            await this.indexed.append(chunk);
            return;
          } catch {
            // The IDB transaction did not confirm a commit. Retain this
            // chunk in memory; earlier confirmed pieces remain in IDB.
            this.indexedDisabled = true;
          }
        }
        this.keepInMemory(chunk);
        return;
      }
      try {
        await this.writer.write(chunk);
        this.confirmedBytes += chunk.size;
      } catch {
        // Write may have partially succeeded. The committed prefix remains
        // authoritative; incomplete bytes after it will be ignored.
        // Keep ALL subsequent pieces in RAM: switching to IDB AFTER this
        // failed chunk would reorder OPFS-prefix + IDB-suffix + RAM-chunk
        // and corrupt the resulting video timeline.
        this.opfsFailed = true;
        this.indexedDisabled = true;
        this.keepInMemory(chunk);
      }
    }).catch(() => {
      this.opfsFailed = true;
      this.indexedDisabled = true;
      this.keepInMemory(chunk);
    });
  }

  /** Detach OPFS bytes before publishing. Keep at most one bounded copy
   * block in JS memory; use browser-owned IDB blobs for long recordings.
   * If copying fails, leave the original spool intact. */
  private async detachPrefix(file: Blob): Promise<Blob[]> {
    if (this.confirmedBytes <= RECORDING_COPY_BLOCK_BYTES)
      return [await detachedRecordingBlock(file.slice(0, this.confirmedBytes))];
    this.ownedPrefix ??= new RecordingIndexedChunks(this.id + "-owned-prefix");
    for (let offset = 0; offset < this.confirmedBytes; offset += RECORDING_COPY_BLOCK_BYTES) {
      const end = Math.min(this.confirmedBytes, offset + RECORDING_COPY_BLOCK_BYTES);
      const block = await detachedRecordingBlock(file.slice(offset, end));
      await this.ownedPrefix.append(block);
    }
    const parts = await this.ownedPrefix.materialize();
    if (parts.reduce((total, block) => total + block.size, 0) !== this.confirmedBytes)
      throw new Error("Detached recording prefix was truncated; original retained");
    return parts;
  }

  /** Materialize a Blob with independent backing and ordered fallback chunks. */
  finish(mime: string): Promise<Blob> {
    if (this.assembled) return this.assembled;
    this.settled = true;
    this.assembled = (async () => {
      // A WebView storage promise can hang indefinitely if its renderer or
      // underlying filesystem stalls. Reject the save rather than leave the
      // camera UI stuck in "saving"; never delete the uncertain staging file.
      await bounded(this.tail, 20000, "Pending recording chunks");
      if (this.writer) await bounded(this.writer.close(), 12000, "Recording file close");
      let prefix: Blob[] = [];
      if (this.confirmedBytes > 0) {
        if (!this.handle) throw new Error("Temporary recording file lost");
        const file = await bounded(this.handle.getFile(), 12000, "Recording file read");
        if (file.size < this.confirmedBytes)
          throw new Error("Temporary recording was truncated; original data retained");
        prefix = await this.detachPrefix(file);
      }
      // All confirmed IndexedDB chunks were appended after the OPFS prefix
      // and before the fallback array: preserve the original byte order.
      const indexedParts = this.indexed ? await this.indexed.materialize() : [];
      return new Blob([
        ...prefix, ...indexedParts, ...this.fallback,
      ], { type: mime });
    })();
    return this.assembled;
  }

  /** Only remove temporary material AFTER the permanent clip is verified. */
  async clearAfterSave(): Promise<void> {
    if (!this.assembled) return;
    await this.assembled;
    this.fallback = [];
    if (this.indexed) {
      try { await this.indexed.clearAfterSave(); } catch { /* Keep original staged pieces. */ }
    }
    if (this.ownedPrefix) {
      try { await this.ownedPrefix.clearAfterSave(); } catch { /* Retain independent staged pieces. */ }
    }
    if (this.root && this.handle) {
      try { await bounded(this.root.removeEntry(this.filename), 8000, "Recording staging cleanup"); }
      catch { /* Retain safe temporary data. */ }
    }
  }
}
