/**
 * Pure-JS ISO/IEC 18004 QR Code SVG Generator (Byte Mode, EC Level M, Versions 1-10).
 * Generates real scannable UPI payment QR codes with zero external dependencies.
 */
(function (global) {
  'use strict';

  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGalois() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEc(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const res = new Uint8Array(data.length + ecLen);
    res.set(data);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // Versions 1..10 at EC Level M
  const VERSION_SPECS = [
    null,
    { ver: 1, dataBytes: 16, ecPerBlock: 10, g1Count: 1, g1Data: 16, g2Count: 0, g2Data: 0, align: [] },
    { ver: 2, dataBytes: 28, ecPerBlock: 16, g1Count: 1, g1Data: 28, g2Count: 0, g2Data: 0, align: [6, 18] },
    { ver: 3, dataBytes: 44, ecPerBlock: 26, g1Count: 1, g1Data: 44, g2Count: 0, g2Data: 0, align: [6, 22] },
    { ver: 4, dataBytes: 64, ecPerBlock: 18, g1Count: 2, g1Data: 32, g2Count: 0, g2Data: 0, align: [6, 26] },
    { ver: 5, dataBytes: 86, ecPerBlock: 24, g1Count: 2, g1Data: 43, g2Count: 0, g2Data: 0, align: [6, 30] },
    { ver: 6, dataBytes: 108, ecPerBlock: 16, g1Count: 4, g1Data: 27, g2Count: 0, g2Data: 0, align: [6, 34] },
    { ver: 7, dataBytes: 124, ecPerBlock: 18, g1Count: 4, g1Data: 31, g2Count: 0, g2Data: 0, align: [6, 22, 38] },
    { ver: 8, dataBytes: 154, ecPerBlock: 22, g1Count: 2, g1Data: 38, g2Count: 2, g2Data: 39, align: [6, 24, 42] },
    { ver: 9, dataBytes: 182, ecPerBlock: 22, g1Count: 3, g1Data: 36, g2Count: 2, g2Data: 37, align: [6, 26, 46] },
    { ver: 10, dataBytes: 216, ecPerBlock: 26, g1Count: 4, g1Data: 43, g2Count: 1, g2Data: 44, align: [6, 28, 50] }
  ];

  function pickVersion(byteLen) {
    for (let v = 1; v < VERSION_SPECS.length; v++) {
      const spec = VERSION_SPECS[v];
      const headerBits = v <= 9 ? 12 : 20; // 4-bit mode + 8/16-bit count
      const neededBits = headerBits + byteLen * 8;
      if (neededBits <= spec.dataBytes * 8) return spec;
    }
    throw new Error('QR payload too long');
  }

  function buildDataCodewords(bytes, spec) {
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, spec.ver <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = spec.dataBytes * 8;
    const term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    const out = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      out.push(byte);
    }
    const pads = [0xec, 0x11];
    let pIdx = 0;
    while (out.length < spec.dataBytes) {
      out.push(pads[pIdx % 2]);
      pIdx++;
    }
    return new Uint8Array(out);
  }

  function interleaveBlocks(dataBytes, spec) {
    const blocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < spec.g1Count; i++) {
      const slice = dataBytes.slice(offset, offset + spec.g1Data);
      offset += spec.g1Data;
      blocks.push(slice);
      ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock));
    }
    for (let i = 0; i < spec.g2Count; i++) {
      const slice = dataBytes.slice(offset, offset + spec.g2Data);
      offset += spec.g2Data;
      blocks.push(slice);
      ecBlocks.push(rsComputeEc(slice, spec.ecPerBlock));
    }

    const result = [];
    const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
    for (let i = 0; i < maxDataLen; i++) {
      for (const b of blocks) {
        if (i < b.length) result.push(b[i]);
      }
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (const eb of ecBlocks) result.push(eb[i]);
    }
    return result;
  }

  function bchFormatInfo(maskId) {
    // EC level M = 00
    const data = (0b00 << 3) | maskId;
    let rem = data << 10;
    const poly = 0b10100110111;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= poly << (i - 10);
    }
    return ((data << 10) | rem) ^ 0b101010000010010;
  }

  function bchVersionInfo(ver) {
    let rem = ver << 12;
    const poly = 0b1111100100101;
    for (let i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) rem ^= poly << (i - 12);
    }
    return (ver << 12) | rem;
  }

  function createMatrix(spec) {
    const size = spec.ver * 4 + 17;
    const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunc(r, c, val) {
      grid[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    }

    function drawFinder(r0, c0) {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r, c, inOuter && (onBorder || inCore));
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // Alignment patterns
    const pos = spec.align;
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        const r = pos[i];
        const c = pos[j];
        if (isFunc[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunc(r + dr, c + dc, dist === 2 || dist === 0);
          }
        }
      }
    }

    // Dark module
    setFunc(size - 8, 8, 1);

    // Reserve format info cells
    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        isFunc[8][i] = 1;
        isFunc[i][8] = 1;
      }
    }
    for (let i = 0; i < 8; i++) {
      isFunc[8][size - 1 - i] = 1;
      isFunc[size - 1 - i][8] = 1;
    }

    // Version info for ver >= 7
    if (spec.ver >= 7) {
      const vBits = bchVersionInfo(spec.ver);
      for (let i = 0; i < 18; i++) {
        const bit = (vBits >>> i) & 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setFunc(r, c, bit);
        setFunc(c, r, bit);
      }
    }

    return { size, grid, isFunc };
  }

  function placeData(matrix, codewords) {
    const { size, grid, isFunc } = matrix;
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let dir = -1;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < size; i++) {
        const r = dir === -1 ? size - 1 - i : i;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!isFunc[r][c]) {
            let bit = 0;
            if (bitIdx < totalBits) {
              bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            grid[r][c] = bit;
          }
        }
      }
      dir = -dir;
    }
  }

  function applyMaskAndFormat(matrix, maskId) {
    const { size, grid, isFunc } = matrix;
    const masked = grid.map((row) => new Int8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (isFunc[r][c]) continue;
        let flip = false;
        switch (maskId) {
          case 0: flip = (r + c) % 2 === 0; break;
          case 1: flip = r % 2 === 0; break;
          case 2: flip = c % 3 === 0; break;
          case 3: flip = (r + c) % 3 === 0; break;
          case 4: flip = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; break;
          case 5: flip = ((r * c) % 2 + (r * c) % 3) === 0; break;
          case 6: flip = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0; break;
          case 7: flip = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0; break;
        }
        if (flip) masked[r][c] ^= 1;
      }
    }

    const fmt = bchFormatInfo(maskId);
    for (let i = 0; i < 15; i++) {
      const bit = (fmt >>> i) & 1;
      if (i < 6) masked[i][8] = bit;
      else if (i < 8) masked[i + 1][8] = bit;
      else masked[size - 15 + i][8] = bit;

      if (i < 8) masked[8][size - 1 - i] = bit;
      else if (i < 9) masked[8][15 - i] = bit;
      else masked[8][14 - i] = bit;
    }
    return masked;
  }

  function penaltyScore(grid) {
    const n = grid.length;
    let score = 0;
    // Rule 1: 5+ consecutive same color
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 1; c < n; c++) {
        if (grid[r][c] === grid[r][c - 1]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
    for (let c = 0; c < n; c++) {
      let run = 1;
      for (let r = 1; r < n; r++) {
        if (grid[r][c] === grid[r - 1][c]) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < n - 1; r++) {
      for (let c = 0; c < n - 1; c++) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    return score;
  }

  function encodeQrMatrix(text) {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(String(text));
    const spec = pickVersion(bytes.length);
    const dataCw = buildDataCodewords(bytes, spec);
    const allCw = interleaveBlocks(dataCw, spec);
    const matrix = createMatrix(spec);
    placeData(matrix, allCw);

    let bestGrid = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const candidate = applyMaskAndFormat(matrix, m);
      const s = penaltyScore(candidate);
      if (s < bestScore) {
        bestScore = s;
        bestGrid = candidate;
      }
    }
    return bestGrid;
  }

  function renderQrSvg(text, pxSize = 220) {
    const grid = encodeQrMatrix(text);
    const n = grid.length;
    const quiet = 3;
    const dim = n + quiet * 2;
    let rects = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (grid[r][c] === 1) {
          rects += `<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1" fill="#0B0F17"/>`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges" role="img" aria-label="UPI Payment QR Code"><rect width="${dim}" height="${dim}" fill="#FFFFFF" rx="2"/>${rects}</svg>`;
  }

  global.renderQrSvg = renderQrSvg;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { renderQrSvg, encodeQrMatrix };
  }
})(typeof window !== 'undefined' ? window : globalThis);
