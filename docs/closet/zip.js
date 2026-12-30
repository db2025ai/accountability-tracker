/* A small zip writer (no compression: photos are already compressed). files = [{ name, data: Uint8Array }] */
window.makeZip = files => {
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
  const crc = d => { let c = ~0; for (let i = 0; i < d.length; i++) c = table[(c ^ d[i]) & 255] ^ c >>> 8; return ~c >>> 0; };
  const le = (n, size) => Array.from({ length: size }, (_, i) => n >>> 8 * i & 255), parts = [], dir = [];
  const now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, date = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate();
  let at = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), head = [...le(20, 2), ...le(0x0800, 2), ...le(0, 2), ...le(time, 2), ...le(date, 2), ...le(crc(f.data), 4), ...le(f.data.length, 4), ...le(f.data.length, 4), ...le(name.length, 2), ...le(0, 2)];
    parts.push(new Uint8Array([...le(0x04034b50, 4), ...head]), name, f.data);
    dir.push(new Uint8Array([...le(0x02014b50, 4), ...le(20, 2), ...head, ...le(0, 2), ...le(0, 2), ...le(0, 2), ...le(0, 4), ...le(at, 4)]), name);
    at += 30 + name.length + f.data.length;
  }
  const size = dir.reduce((n, d) => n + d.length, 0);
  return new Blob([...parts, ...dir, new Uint8Array([...le(0x06054b50, 4), ...le(0, 4), ...le(files.length, 2), ...le(files.length, 2), ...le(size, 4), ...le(at, 4), ...le(0, 2)])], { type: 'application/zip' });
};
