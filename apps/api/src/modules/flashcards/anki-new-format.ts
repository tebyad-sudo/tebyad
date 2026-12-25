import { zstdDecompressSync } from 'node:zlib';

/**
 * Helpers for the newest Anki package (`collection.anki21b`): the collection, the media list and every media
 * file are zstd-compressed, note types live in their own tables, and the media list is protobuf instead of JSON.
 */

/** Decompresses with an output limit, so a small file cannot expand without bound. */
export const zstd = (data: Uint8Array, maxBytes: number): Uint8Array => new Uint8Array(zstdDecompressSync(data, { maxOutputLength: Math.max(1, maxBytes) }));

type Field = { no: number; value: number | Uint8Array };

/** Minimal protobuf reader: varints and length-delimited fields; fixed-size fields are skipped. */
function* protoFields(buf: Uint8Array): Generator<Field> {
  let at = 0;
  const varint = () => {
    let result = 0;
    let factor = 1;
    for (;;) {
      const byte = buf[at++];
      if (byte === undefined) throw new RangeError('truncated protobuf');
      result += (byte & 0x7f) * factor;
      if (byte < 0x80) return result;
      factor *= 128;
    }
  };
  while (at < buf.length) {
    const tag = varint();
    const no = Math.floor(tag / 8);
    const wire = tag % 8;
    if (wire === 0) yield { no, value: varint() };
    else if (wire === 2) {
      const length = varint();
      if (at + length > buf.length) throw new RangeError('truncated protobuf');
      yield { no, value: buf.subarray(at, at + length) };
      at += length;
    } else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else throw new RangeError('unknown protobuf wire type');
  }
}

/** NoteType config: field 1 is the kind, 0 (absent) normal and 1 cloze. */
export function isClozeConfig(config: Uint8Array): boolean {
  for (const f of protoFields(config)) if (f.no === 1) return f.value === 1;
  return false;
}

/** MediaEntries { repeated MediaEntry entries = 1 }, MediaEntry { string name = 1 }; the position is the file name in the zip. */
export function mediaNames(list: Uint8Array): string[] {
  const names: string[] = [];
  for (const entry of protoFields(list)) {
    if (entry.no !== 1 || typeof entry.value === 'number') continue;
    let name = '';
    for (const f of protoFields(entry.value)) if (f.no === 1 && typeof f.value !== 'number') name = new TextDecoder().decode(f.value);
    names.push(name);
  }
  return names;
}
