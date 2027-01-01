package com.editor.monostudio.processes;

import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Bounded per-process log ring buffer enforcing both byte budget (default 2 MB)
 * and line cap (5000 lines), tracking monotonic byte offsets for incremental tailing.
 */
public final class LogRingBuffer {

    public static final int DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
    public static final int DEFAULT_MAX_LINES = 5000;

    private static final class Chunk {
        final long startOffset;
        final byte[] bytes;

        Chunk(long startOffset, byte[] bytes) {
            this.startOffset = startOffset;
            this.bytes = bytes;
        }
    }

    private final Deque<Chunk> chunks = new ArrayDeque<>();
    private final int maxLines;
    private int maxBytes;
    private int currentBytes = 0;
    private int currentLines = 0;
    private long headOffset = 0L;
    private long tailOffset = 0L;

    public LogRingBuffer() {
        this(DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES);
    }

    public LogRingBuffer(int maxBytes, int maxLines) {
        this.maxBytes = Math.max(64 * 1024, maxBytes);
        this.maxLines = Math.max(100, maxLines);
    }

    public synchronized void setMaxBytes(int bytes) {
        this.maxBytes = Math.max(256 * 1024, bytes);
        trimToBudget();
    }

    public synchronized void append(String text) {
        if (text == null || text.isEmpty()) return;
        byte[] data = text.getBytes(StandardCharsets.UTF_8);
        if (data.length == 0) return;

        // If a single write exceeds the entire budget, retain only its tail
        if (data.length > maxBytes) {
            int keep = maxBytes;
            byte[] slice = new byte[keep];
            System.arraycopy(data, data.length - keep, slice, 0, keep);
            long skipped = data.length - keep;
            chunks.clear();
            currentBytes = 0;
            currentLines = 0;
            headOffset = tailOffset + skipped;
            tailOffset += data.length;
            chunks.addLast(new Chunk(headOffset, slice));
            currentBytes = keep;
            currentLines = countNewlines(slice);
            return;
        }

        Chunk c = new Chunk(tailOffset, data);
        chunks.addLast(c);
        tailOffset += data.length;
        currentBytes += data.length;
        currentLines += Math.max(1, countNewlines(data));
        trimToBudget();
    }

    private void trimToBudget() {
        while ((currentBytes > maxBytes || currentLines > maxLines) && chunks.size() > 1) {
            Chunk removed = chunks.pollFirst();
            if (removed == null) break;
            currentBytes -= removed.bytes.length;
            currentLines = Math.max(0, currentLines - Math.max(1, countNewlines(removed.bytes)));
            Chunk next = chunks.peekFirst();
            headOffset = next != null ? next.startOffset : tailOffset;
        }
    }

    private static int countNewlines(byte[] data) {
        int count = 0;
        for (byte b : data) {
            if (b == '\n') count++;
        }
        return count;
    }

    public static final class LogSlice {
        public final String chunk;
        public final long nextOffset;
        public final boolean truncated;

        LogSlice(String chunk, long nextOffset, boolean truncated) {
            this.chunk = chunk;
            this.nextOffset = nextOffset;
            this.truncated = truncated;
        }
    }

    public synchronized LogSlice readSince(long sinceOffset) {
        long clamped = Math.max(0L, sinceOffset);
        boolean truncated = clamped < headOffset;
        long effectiveStart = Math.max(clamped, headOffset);

        if (effectiveStart >= tailOffset || chunks.isEmpty()) {
            return new LogSlice("", tailOffset, truncated);
        }

        int totalOut = (int) Math.min(Integer.MAX_VALUE, tailOffset - effectiveStart);
        byte[] out = new byte[totalOut];
        int pos = 0;

        for (Chunk c : chunks) {
            long cEnd = c.startOffset + c.bytes.length;
            if (cEnd <= effectiveStart) continue;
            int offsetInChunk = (int) Math.max(0L, effectiveStart - c.startOffset);
            int toCopy = Math.min(c.bytes.length - offsetInChunk, totalOut - pos);
            if (toCopy > 0) {
                System.arraycopy(c.bytes, offsetInChunk, out, pos, toCopy);
                pos += toCopy;
            }
        }

        return new LogSlice(new String(out, 0, pos, StandardCharsets.UTF_8), tailOffset, truncated);
    }

    public synchronized void clear() {
        chunks.clear();
        currentBytes = 0;
        currentLines = 0;
        headOffset = tailOffset;
    }

    public synchronized long getTailOffset() {
        return tailOffset;
    }
}
