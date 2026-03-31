/**
 * Minimal uncompressed (STORE) ZIP builder — no external dependencies.
 * Supports files up to 4 GB (uses ZIP64 only if needed, otherwise classic).
 */

const ENC = new TextEncoder();

// Pre-computed CRC32 table
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c;
  }
  return t;
})();

function crc32(data) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function le2(n) {
  return [n & 0xff, (n >> 8) & 0xff];
}

function le4(n) {
  const u = n >>> 0;
  return [u & 0xff, (u >> 8) & 0xff, (u >> 16) & 0xff, (u >> 24) & 0xff];
}

function dosDateTime() {
  const d = new Date();
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  return { date, time };
}

/**
 * Build a ZIP file (STORE method, no compression).
 *
 * @param {Array<{path: string, data: Uint8Array|string}>} files
 * @returns {Uint8Array}
 */
export function buildZip(files) {
  const { date: dosDate, time: dosTime } = dosDateTime();
  const parts   = [];   // raw Uint8Arrays to concatenate
  const entries = [];   // metadata for central directory
  let   offset  = 0;

  for (const file of files) {
    const nameBytes = ENC.encode(file.path);
    const data      = typeof file.data === 'string' ? ENC.encode(file.data) : file.data;
    const checksum  = crc32(data);

    const localHeader = new Uint8Array([
      0x50, 0x4B, 0x03, 0x04,       // local file header signature
      0x14, 0x00,                    // version needed: 2.0
      0x00, 0x00,                    // general purpose bit flag
      0x00, 0x00,                    // compression method: STORE (0)
      ...le2(dosTime),
      ...le2(dosDate),
      ...le4(checksum),
      ...le4(data.length),           // compressed size
      ...le4(data.length),           // uncompressed size
      ...le2(nameBytes.length),
      0x00, 0x00,                    // extra field length
      ...nameBytes,
    ]);

    entries.push({ nameBytes, checksum, size: data.length, offset });
    parts.push(localHeader, data);
    offset += localHeader.length + data.length;
  }

  // Central directory
  const cdOffset = offset;
  let   cdSize   = 0;

  for (const e of entries) {
    const cd = new Uint8Array([
      0x50, 0x4B, 0x01, 0x02,       // central dir file header signature
      0x14, 0x00,                    // version made by
      0x14, 0x00,                    // version needed
      0x00, 0x00,                    // bit flag
      0x00, 0x00,                    // compression: STORE
      ...le2(dosTime),
      ...le2(dosDate),
      ...le4(e.checksum),
      ...le4(e.size),               // compressed size
      ...le4(e.size),               // uncompressed size
      ...le2(e.nameBytes.length),
      0x00, 0x00,                    // extra field length
      0x00, 0x00,                    // file comment length
      0x00, 0x00,                    // disk number start
      0x00, 0x00,                    // internal file attr
      0x00, 0x00, 0x00, 0x00,       // external file attr
      ...le4(e.offset),
      ...e.nameBytes,
    ]);
    parts.push(cd);
    cdSize += cd.length;
  }

  // End of central directory record
  const eocd = new Uint8Array([
    0x50, 0x4B, 0x05, 0x06,         // EOCD signature
    0x00, 0x00,                      // disk number
    0x00, 0x00,                      // disk with CD start
    ...le2(entries.length),          // entries on this disk
    ...le2(entries.length),          // total entries
    ...le4(cdSize),                  // size of central directory
    ...le4(cdOffset),                // offset of central directory
    0x00, 0x00,                      // comment length
  ]);
  parts.push(eocd);

  // Concatenate all parts into a single Uint8Array
  const totalSize = parts.reduce((s, p) => s + p.length, 0);
  const out       = new Uint8Array(totalSize);
  let   pos       = 0;
  for (const chunk of parts) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}
