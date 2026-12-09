/**
 * Streaming RFC 1321 MD5 digest helper for Google Drive fallback integrity checks
 * when Drive has not yet populated `sha256Checksum` on an uploaded file (M3).
 *
 * Processes chunks via `Blob.stream()` so large files are never buffered in RAM.
 */

const K = new Uint32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]);

const S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

class IncrementalMd5 {
  private a0 = 0x67452301;
  private b0 = 0xefcdab89;
  private c0 = 0x98badcfe;
  private d0 = 0x10325476;
  private block = new Uint8Array(64);
  private blockLen = 0;
  private totalBytes = 0;

  update(chunk: Uint8Array): void {
    this.totalBytes += chunk.byteLength;
    let offset = 0;
    if (this.blockLen > 0) {
      const needed = 64 - this.blockLen;
      const take = Math.min(needed, chunk.byteLength);
      this.block.set(chunk.subarray(0, take), this.blockLen);
      this.blockLen += take;
      offset += take;
      if (this.blockLen === 64) {
        this.processBlock(this.block, 0);
        this.blockLen = 0;
      }
    }
    while (offset + 64 <= chunk.byteLength) {
      this.processBlock(chunk, offset);
      offset += 64;
    }
    if (offset < chunk.byteLength) {
      this.block.set(chunk.subarray(offset), 0);
      this.blockLen = chunk.byteLength - offset;
    }
  }

  private processBlock(buf: Uint8Array, start: number): void {
    const view = new DataView(buf.buffer, buf.byteOffset + start, 64);
    const M = new Uint32Array(16);
    for (let i = 0; i < 16; i++) M[i] = view.getUint32(i * 4, true);

    let a = this.a0;
    let b = this.b0;
    let c = this.c0;
    let d = this.d0;

    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) & 15;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) & 15;
      }
      const temp = d;
      d = c;
      c = b;
      const sum = (a + f + K[i] + M[g]) >>> 0;
      const shift = S[i];
      b = (b + ((sum << shift) | (sum >>> (32 - shift)))) >>> 0;
      a = temp;
    }

    this.a0 = (this.a0 + a) >>> 0;
    this.b0 = (this.b0 + b) >>> 0;
    this.c0 = (this.c0 + c) >>> 0;
    this.d0 = (this.d0 + d) >>> 0;
  }

  digestHex(): string {
    const pad = new Uint8Array(this.blockLen < 56 ? 64 - this.blockLen : 128 - this.blockLen);
    pad[0] = 0x80;
    const bitLen = BigInt(this.totalBytes) * 8n;
    const view = new DataView(pad.buffer, pad.byteOffset, pad.byteLength);
    view.setUint32(pad.byteLength - 8, Number(bitLen & 0xffffffffn), true);
    view.setUint32(pad.byteLength - 4, Number((bitLen >> 32n) & 0xffffffffn), true);

    const savedTotal = this.totalBytes;
    this.update(pad);
    this.totalBytes = savedTotal;

    const out = new Uint8Array(16);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, this.a0, true);
    outView.setUint32(4, this.b0, true);
    outView.setUint32(8, this.c0, true);
    outView.setUint32(12, this.d0, true);
    return Array.from(out, (b) => b.toString(16).padStart(2, "0")).join("");
  }
}

export async function md5Blob(blob: Blob, signal?: AbortSignal): Promise<string> {
  const md5 = new IncrementalMd5();
  const stream = blob.stream();
  const reader = stream.getReader();
  try {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException("Google Drive operation was cancelled.", "AbortError");
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) md5.update(value);
    }
  } finally {
    reader.releaseLock();
  }
  return md5.digestHex();
}
