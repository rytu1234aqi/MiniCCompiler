// UTF-8 ZIP in store mode. The offline build has no dependency on a server or a compression API.
const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i;
  for (let j = 0; j < 8; j++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});
function crc32(data: Uint8Array) {
  let n = 0xffffffff;
  for (const b of data) n = crcTable[(n ^ b) & 255] ^ (n >>> 8);
  return ~n >>> 0;
}
export function archive(files: Map<string, string>) {
  const blocks: BlobPart[] = [],
    index: BlobPart[] = [];
  let offset = 0,
    size = 0;
  const now = new Date(),
    date =
      ((now.getFullYear() - 1980) << 9) |
      ((now.getMonth() + 1) << 5) |
      now.getDate();
  const time =
    (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  for (const [name, txt] of files) {
    const path = encoder.encode("MiniC-验收材料/" + name),
      data = encoder.encode(txt);
    const header = new ArrayBuffer(30),
      h = new DataView(header);
    h.setUint32(0, 0x04034b50, true);
    h.setUint16(4, 20, true);
    h.setUint16(6, 0x800, true);
    h.setUint16(10, time, true);
    h.setUint16(12, date, true);
    h.setUint32(14, crc32(data), true);
    h.setUint32(18, data.length, true);
    h.setUint32(22, data.length, true);
    h.setUint16(26, path.length, true);
    const record = new ArrayBuffer(46),
      r = new DataView(record);
    r.setUint32(0, 0x02014b50, true);
    r.setUint16(4, 20, true);
    new Uint8Array(record, 6).set(new Uint8Array(header, 4));
    r.setUint32(42, offset, true);
    blocks.push(header, path, data);
    index.push(record, path);
    size += 46 + path.length;
    offset += 30 + path.length + data.length;
  }
  const end = new ArrayBuffer(22),
    e = new DataView(end);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.size, true);
  e.setUint16(10, files.size, true);
  e.setUint32(12, size, true);
  e.setUint32(16, offset, true);
  return new Blob([...blocks, ...index, end], { type: "application/zip" });
}
