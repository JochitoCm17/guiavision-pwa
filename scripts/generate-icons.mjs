// Genera iconos PNG (negro puro + ojo amarillo) sin dependencias externas: node scripts/generate-icons.mjs
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function makePng(size, scale) {
  const SS = 3; // supermuestreo para bordes suaves
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const c = size / 2;
  const R = (size / 2) * scale;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let acc = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const px = (x + (sx + 0.5) / SS - c) / R;
          const py = (y + (sy + 0.5) / SS - c) / R;
          const d = Math.hypot(px, py);
          // Ojo: contorno de almendra (intersección de dos círculos) + iris + pupila
          const lens = Math.hypot(px, py + 1.2) <= 1.9 && Math.hypot(px, py - 1.2) <= 1.9;
          const lensInner = Math.hypot(px, py + 1.2) <= 1.62 && Math.hypot(px, py - 1.2) <= 1.62;
          const ring = lens && !lensInner;
          const iris = d <= 0.42 && d > 0.2;
          if (ring || iris) acc++;
        }
      const v = acc / (SS * SS);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = Math.round(253 * v);
      raw[o + 1] = Math.round(224 * v);
      raw[o + 2] = Math.round(71 * v);
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("public/icons", { recursive: true });
writeFileSync("public/icons/icon-192.png", makePng(192, 0.9));
writeFileSync("public/icons/icon-512.png", makePng(512, 0.9));
writeFileSync("public/icons/icon-maskable-512.png", makePng(512, 0.62)); // zona segura para máscara
console.log("Iconos generados en public/icons");
