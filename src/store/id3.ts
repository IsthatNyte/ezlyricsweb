export interface EmbeddedId3Tags {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly coverBlob?: Blob;
}

function readSynchsafe(view: DataView, offset: number): number {
  return (
    ((view.getUint8(offset) & 0x7f) << 21) |
    ((view.getUint8(offset + 1) & 0x7f) << 14) |
    ((view.getUint8(offset + 2) & 0x7f) << 7) |
    (view.getUint8(offset + 3) & 0x7f)
  );
}

function decodeTextFrame(bytes: Uint8Array): string {
  if (bytes.length < 2) return "";
  const encoding = bytes[0] ?? 0;
  const payload = bytes.subarray(1);
  try {
    if (encoding === 1 || encoding === 2) {
      return new TextDecoder("utf-16").decode(payload).replace(/\0/g, "").trim();
    }
    if (encoding === 3) {
      return new TextDecoder("utf-8").decode(payload).replace(/\0/g, "").trim();
    }
    return new TextDecoder("iso-8859-1").decode(payload).replace(/\0/g, "").trim();
  } catch {
    return "";
  }
}

function parseApicFrame(bytes: Uint8Array): Blob | undefined {
  if (bytes.length < 10) return undefined;
  const encoding = bytes[0] ?? 0;
  let idx = 1;

  // Read null-terminated MIME string
  let mimeEnd = idx;
  while (mimeEnd < bytes.length && bytes[mimeEnd] !== 0) {
    mimeEnd++;
  }
  const mime =
    new TextDecoder("iso-8859-1").decode(bytes.subarray(idx, mimeEnd)).trim() || "image/jpeg";
  idx = mimeEnd + 1;

  // Skip picture type byte
  idx += 1;

  // Skip null-terminated description
  if (encoding === 1 || encoding === 2) {
    while (idx + 1 < bytes.length && !(bytes[idx] === 0 && bytes[idx + 1] === 0)) {
      idx += 2;
    }
    idx += 2;
  } else {
    while (idx < bytes.length && bytes[idx] !== 0) {
      idx++;
    }
    idx += 1;
  }

  if (idx >= bytes.length) return undefined;
  const imgSlice = bytes.slice(idx);
  return new Blob([imgSlice], { type: mime.includes("/") ? mime : "image/jpeg" });
}

export async function readId3TagsFromFile(file: File): Promise<EmbeddedId3Tags> {
  // Only read up to the first 1.5 MB header slice (never decode audio!)
  const headLen = Math.min(file.size, 1572864);
  if (headLen < 10) return {};

  const buf = await file.slice(0, headLen).arrayBuffer();
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  // Check "ID3" magic header
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) {
    return {};
  }

  const version = bytes[3] ?? 3;
  const tagSize = Math.min(headLen - 10, readSynchsafe(view, 6));
  const limit = 10 + tagSize;

  let offset = 10;
  let title: string | undefined;
  let artist: string | undefined;
  let album: string | undefined;
  let coverBlob: Blob | undefined;

  while (offset + 10 <= limit) {
    const id0 = bytes[offset] ?? 0;
    if (id0 === 0) break;

    const frameId = String.fromCharCode(
      bytes[offset] ?? 0,
      bytes[offset + 1] ?? 0,
      bytes[offset + 2] ?? 0,
      bytes[offset + 3] ?? 0
    );

    const frameSize =
      version >= 4 ? readSynchsafe(view, offset + 4) : view.getUint32(offset + 4, false);
    if (frameSize <= 0 || offset + 10 + frameSize > limit) break;

    const dataStart = offset + 10;
    const frameBytes = bytes.subarray(dataStart, dataStart + frameSize);

    if (frameId === "TIT2" && !title) {
      const v = decodeTextFrame(frameBytes);
      if (v) title = v;
    } else if (frameId === "TPE1" && !artist) {
      const v = decodeTextFrame(frameBytes);
      if (v) artist = v;
    } else if (frameId === "TALB" && !album) {
      const v = decodeTextFrame(frameBytes);
      if (v) album = v;
    } else if (frameId === "APIC" && !coverBlob) {
      coverBlob = parseApicFrame(frameBytes);
    }

    offset = dataStart + frameSize;
  }

  return {
    ...(title ? { title } : {}),
    ...(artist ? { artist } : {}),
    ...(album ? { album } : {}),
    ...(coverBlob ? { coverBlob } : {}),
  };
}
