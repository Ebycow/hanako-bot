// 通話デモで動かすはなこ（パーツ分けしたパペット）の画像を、サイト用に軽くする。
// パーツ分けの書き出し（20枚の透過PNG と rig_meta.json）を読み、
// 縮小 → 透明な余白を切り落とし → WebP にして、src/assets/puppet/hanako/ に置く。
//
// 使い方:
//     node tools/puppet/make-assets.mjs <書き出しのフォルダ> [出力先]
//
// 考え方とハマりどころは README.md を参照。
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const [src, out = join(here, '../../src/assets/puppet/hanako')] = process.argv.slice(2);
if (!src) {
    console.error('使い方: node tools/puppet/make-assets.mjs <書き出しのフォルダ> [出力先]');
    process.exit(1);
}

// 表示は横 250px くらい（高解像度の画面で 500px）なので、元の 960×1280 の半分で足りる
const W = 480;
const H = 640;
// これより薄い画素は見えないノイズとして、余白の判定から外す（不透明度 1% ≒ 3/255）
const ALPHA_MIN = 3;
// 切り落とした端で、線形補間が隣の画素を拾っても欠けないよう、少し余白を残す
const PAD = 2;
const QUALITY = 85;

const meta = JSON.parse(readFileSync(join(src, 'rig_meta.json'), 'utf8'));
const round = (v) => Math.round(v * 1e5) / 1e5;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const layers = {};
let total = 0;
for (const file of readdirSync(src).filter((f) => f.endsWith('.png')).sort()) {
    const id = basename(file, '.png');
    const { data } = await sharp(join(src, file))
        .resize(W, H, { fit: 'fill' })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

    let x0 = W;
    let y0 = H;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            if (data[(y * W + x) * 4 + 3] < ALPHA_MIN) continue;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
        }
    }
    if (x1 < 0) throw new Error(`${file} に見える画素がありません`);
    x0 = Math.max(0, x0 - PAD);
    y0 = Math.max(0, y0 - PAD);
    x1 = Math.min(W - 1, x1 + PAD);
    y1 = Math.min(H - 1, y1 + PAD);
    const width = x1 - x0 + 1;
    const height = y1 - y0 + 1;

    const webp = await sharp(data, { raw: { width: W, height: H, channels: 4 } })
        .extract({ left: x0, top: y0, width, height })
        // exact: 透明な画素の色を残す。消すと、縁を補間したときに黒っぽいふちが出る
        .webp({ quality: QUALITY, alphaQuality: 100, effort: 6, exact: true })
        .toBuffer();
    writeFileSync(join(out, `${id}.webp`), webp);
    total += webp.length;

    const bbox = meta.bboxes[file];
    if (!bbox) throw new Error(`rig_meta.json に ${file} の範囲がありません`);
    layers[id] = {
        bbox,
        crop: [round(x0 / W), round(y0 / H), round(width / W), round(height / H)],
    };
    console.log(`${id}.webp  ${width}×${height}  ${(webp.length / 1024).toFixed(1)}KB`);
}

const rig = {
    width: W,
    height: H,
    headTiltRad: meta.headTiltRad,
    pivots: meta.pivots,
    layers,
};
writeFileSync(join(out, 'rig.json'), `${JSON.stringify(rig, null, 4)}\n`);
console.log(`合計 ${(total / 1024).toFixed(0)}KB → ${out}`);
