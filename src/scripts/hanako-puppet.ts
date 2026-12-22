// はなこをパペットアニメーションで動かす（WebGL2、ライブラリなし）。
// パーツ分けした透過画像を、格子状のメッシュに貼って変形させ、首振り・まばたき・口パク・髪や耳の揺れを付ける。
// パーツ分けの書き出しに付いていた組み込み用のウィジェット（hanako-widget.js）を、サイトで使う機能だけにして移したもの。
// 絵は2種類（モデル）ある。cheer: 口元に手を添えて呼びかける（通話デモ）/ hug: クッションを抱きしめる（トップのヒーロー）
// 画像は tools/puppet/make-assets.mjs で、透明な余白を切り落として WebP にしている（rig.json の crop）

/** rig.json の中身。座標はどれも、元の絵全体を 0〜1 とした値 */
export type HanakoRig = {
    width: number;
    height: number;
    /** 絵の中で、顔がもともと傾いている角度 */
    headTiltRad: number;
    /** 動かすときの軸。neck・head・eyeLeft など。モデルによって、手やエフェクトの軸が増える */
    pivots: Record<string, number[]>;
    layers: Record<
        string,
        {
            /** メッシュを張る範囲 [x0, y0, x1, y1] */
            bbox: number[];
            /** 画像を切り出した範囲 [x, y, 幅, 高さ] */
            crop: number[];
        }
    >;
};

export type Expression = 'happy' | 'smile' | 'closed' | 'wink' | 'talk';
/** wave: 手を振ってウインク / happy: 目を細めてにっこり / hug: 目を細めて、クッションをぎゅっと抱きしめる */
export type Reaction = 'wave' | 'happy' | 'hug';
/** 数秒で終わる仕草。
    greet: ぴょんと跳ねてウインク / tilt: 耳を立てて首をかしげる / nuzzle: クッションに頬ずり /
    bop: 音に乗って左右に揺れる / doze: うとうとして、はっと起きる（wake でも起きる） */
export type Act = 'greet' | 'tilt' | 'nuzzle' | 'bop' | 'doze';

const ACT_SECONDS: Record<Act, number> = { greet: 1.7, tilt: 2.3, nuzzle: 2.6, bop: 2.6, doze: 3.6 };

/** 仕草やなでなでで、いつもの姿勢に足す分 */
type Pose = {
    /** 首の向き（度）。x: 右 / y: 上 / z: 時計回りの傾き */
    x: number;
    y: number;
    z: number;
    /** 頭ごとずらす量（絵の大きさを 1 とした値） */
    headX: number;
    headY: number;
    /** まぶたの開き。1 より大きいと、見開く */
    eyeL: number;
    eyeR: number;
    /** 耳を外へ寝かせる角度（ラジアン）。負なら内へ立てる */
    ears: number;
    blush: number;
    /** クッションの顔の目を細める度合い */
    plushSquint: number;
    /** マウスを追う度合い */
    follow: number;
};
const REST_POSE: Pose = { x: 0, y: 0, z: 0, headX: 0, headY: 0, eyeL: 1, eyeR: 1, ears: 0, blush: 0, plushSquint: 0, follow: 1 };

type Group =
    | 'back_hair'
    | 'ear_left'
    | 'ear_right'
    | 'ahoge'
    | 'body'
    | 'face'
    | 'eye_L'
    | 'eye_R'
    | 'iris_L'
    | 'iris_R'
    | 'closed_L'
    | 'closed_R'
    | 'mouth_closed'
    | 'mouth_open'
    | 'front_hair'
    | 'left_arm'
    | 'fx_left'
    | 'fx_right'
    | 'fx_rings'
    | 'fx_chat_tl'
    | 'fx_chat_br'
    | 'fx_wave_l'
    | 'fx_wave_br'
    | 'fx_speaker_r'
    | 'fx_sparkle_r';

export type PuppetModel = 'cheer' | 'hug';
type LayerDef = { id: string; group: Group; depth: number; gridX: number; gridY: number; maskId?: string };

// 奥から順に描く。depth は首を振ったときのずれ方（手前ほど大きく動く）、grid はメッシュの細かさ。
// ここまではどちらのモデルにもある、頭と体のパーツ
const HEAD_BODY_LAYERS: LayerDef[] = [
    { id: 'back_hair', group: 'back_hair', depth: -0.34, gridX: 22, gridY: 28 },
    { id: 'ear_left', group: 'ear_left', depth: -0.06, gridX: 12, gridY: 12 },
    { id: 'ear_right', group: 'ear_right', depth: -0.06, gridX: 12, gridY: 12 },
    { id: 'ahoge', group: 'ahoge', depth: 0.24, gridX: 10, gridY: 12 },
    { id: 'body', group: 'body', depth: -0.25, gridX: 22, gridY: 26 },
    { id: 'face_skin', group: 'face', depth: 0.0, gridX: 18, gridY: 20 },
    { id: 'eye_sclera_L', group: 'eye_L', depth: 0.3, gridX: 10, gridY: 10 },
    { id: 'eye_sclera_R', group: 'eye_R', depth: 0.3, gridX: 10, gridY: 10 },
    // 瞳は白目の形で切り抜く（視線を動かしても白目からはみ出さない）
    { id: 'eye_iris_L', group: 'iris_L', depth: 0.32, gridX: 10, gridY: 10, maskId: 'eye_sclera_L' },
    { id: 'eye_iris_R', group: 'iris_R', depth: 0.32, gridX: 10, gridY: 10, maskId: 'eye_sclera_R' },
    { id: 'eye_lashes_L', group: 'eye_L', depth: 0.34, gridX: 10, gridY: 10 },
    { id: 'eye_lashes_R', group: 'eye_R', depth: 0.34, gridX: 10, gridY: 10 },
    { id: 'eye_closed_L', group: 'closed_L', depth: 0.35, gridX: 10, gridY: 10 },
    { id: 'eye_closed_R', group: 'closed_R', depth: 0.35, gridX: 10, gridY: 10 },
    { id: 'mouth_closed', group: 'mouth_closed', depth: 0.34, gridX: 8, gridY: 8 },
    { id: 'mouth_open', group: 'mouth_open', depth: 0.34, gridX: 8, gridY: 8 },
    { id: 'front_hair', group: 'front_hair', depth: 0.42, gridX: 22, gridY: 26 },
];

type ModelDef = {
    layers: LayerDef[];
    /** 視線で瞳をずらす最大の幅（絵全体を 1 とした値）。瞳は白目とほぼ同じ大きさなので、
        大きくずらすと白目の端で瞳が切れ、白目をむいたように見える。上はまつ毛に隠れやすいので、さらに小さく */
    gaze: { x: number; up: number; down: number };
    /** 口を開ききったときの、元の絵の口に対する大きさ */
    mouthOpen: { x: number; y: number };
    /** 笑顔の閉じ目を、顔の傾きに沿って下げる量（絵の高さを 1 とした値）。
        パーツ分けで描かれた閉じ目は、開いた目の上まぶたの高さにあって高く見えるので、開いた目の中ほどまで下げる */
    closedEyeDrop: number;
    /** 赤らめる頬の中心 [左, 右] */
    cheeks: number[];
    /** クッションの顔の目の中心 [左, 右]。なければ、まばたきさせない */
    plushEyes?: number[];
};

const MODELS: Record<PuppetModel, ModelDef> = {
    cheer: {
        layers: [
            ...HEAD_BODY_LAYERS,
            { id: 'left_arm', group: 'left_arm', depth: 0.54, gridX: 14, gridY: 18 },
            { id: 'fx_left', group: 'fx_left', depth: 0.65, gridX: 6, gridY: 6 },
            { id: 'fx_right', group: 'fx_right', depth: 0.65, gridX: 6, gridY: 6 },
        ],
        gaze: { x: 0.006, up: 0.0028, down: 0.004 },
        mouthOpen: { x: 1.04, y: 1.05 },
        closedEyeDrop: 0.004,
        cheeks: [0, 0, 0, 0],
    },
    hug: {
        layers: [
            ...HEAD_BODY_LAYERS,
            { id: 'fx_rings', group: 'fx_rings', depth: 0.56, gridX: 16, gridY: 18 },
            { id: 'fx_chat_tl', group: 'fx_chat_tl', depth: 0.68, gridX: 6, gridY: 6 },
            { id: 'fx_wave_l', group: 'fx_wave_l', depth: 0.68, gridX: 8, gridY: 8 },
            { id: 'fx_speaker_r', group: 'fx_speaker_r', depth: 0.68, gridX: 6, gridY: 6 },
            { id: 'fx_sparkle_r', group: 'fx_sparkle_r', depth: 0.7, gridX: 4, gridY: 4 },
            { id: 'fx_chat_br', group: 'fx_chat_br', depth: 0.68, gridX: 6, gridY: 6 },
            { id: 'fx_wave_br', group: 'fx_wave_br', depth: 0.68, gridX: 8, gridY: 8 },
        ],
        gaze: { x: 0.0055, up: 0.0026, down: 0.0036 },
        // この絵の口はもともと小さいので、大きめに開く
        mouthOpen: { x: 1.08, y: 1.25 },
        closedEyeDrop: 0.01,
        cheeks: [0.402, 0.408, 0.57, 0.446],
        plushEyes: [0.2834, 0.5728, 0.4073, 0.6034],
    },
};

/** うとうとの終わりの、はっと起きてから元に戻るまでの秒数 */
const DOZE_WAKE = 0.9;

class Spring {
    x = 0;
    v = 0;
    constructor(
        private stiffness: number,
        private damping: number,
    ) {}
    step(target: number, dt: number, impulse = 0) {
        this.v += impulse;
        const force = (target - this.x) * this.stiffness - this.v * this.damping;
        this.v += force * dt;
        this.x += this.v * dt;
        return this.x;
    }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
};

const VS_SRC = `#version 300 es
precision highp float;
in vec2 a_pos;
in vec2 a_uv;
in vec2 a_maskUv;
uniform vec2 u_scale;
uniform vec2 u_offset;
out vec2 v_uv;
out vec2 v_maskUv;
void main() {
  vec2 centered = a_pos - vec2(0.5, 0.5);
  gl_Position = vec4(centered.x * u_scale.x + u_offset.x, -centered.y * u_scale.y + u_offset.y, 0.0, 1.0);
  v_uv = a_uv;
  v_maskUv = a_maskUv;
}
`;

// u_crop / u_maskCrop: 画像を切り出した範囲。絵全体での座標を、切り出した画像の中の座標に直す
const FS_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_maskUv;
uniform sampler2D u_tex;
uniform sampler2D u_maskTex;
uniform vec4 u_crop;
uniform vec4 u_maskCrop;
uniform int u_useMask;
uniform float u_alpha;
uniform float u_aspect;
uniform float u_blush;
uniform vec4 u_cheeks;
uniform float u_plushBlink;
uniform vec4 u_plushEyes;
out vec4 outColor;

// 頬の赤み。中心から離れるほど薄い
float cheek(vec2 c) {
  vec2 d = (v_uv - c) * vec2(u_aspect, 1.0) / vec2(0.036, 0.022);
  return exp(-dot(d, d));
}

// クッションの目を縦に潰す。目のまわりの範囲の中だけで縮めるので、範囲の外の絵は動かない
vec2 squint(vec2 p, vec2 c) {
  const vec2 AXIS = vec2(0.956, 0.292); // クッションの傾き
  const vec2 R = vec2(0.05, 0.05);
  vec2 d = (p - c) * vec2(u_aspect, 1.0);
  vec2 l = vec2(dot(d, AXIS), dot(d, vec2(-AXIS.y, AXIS.x)));
  vec2 r = abs(l) / R;
  if (r.x >= 1.0 || r.y >= 1.0) return p;
  float inside = u_plushBlink * (1.0 - smoothstep(0.66, 1.0, r.x));
  // 目の両端を下げて、にっこりした弓形にする
  l.y -= (r.x * r.x * 0.045 - 0.006) * inside * (1.0 - r.y);
  r.y = min(abs(l.y) / R.y, 1.0);
  float k = 1.0 + 3.6 * inside;
  l.y = sign(l.y) * R.y * (1.0 - pow(1.0 - r.y, k));
  return c + (AXIS * l.x + vec2(-AXIS.y, AXIS.x) * l.y) / vec2(u_aspect, 1.0);
}

void main() {
  vec2 pos = v_uv;
  if (u_plushBlink > 0.001) pos = squint(squint(pos, u_plushEyes.xy), u_plushEyes.zw);
  vec2 uv = (pos - u_crop.xy) / u_crop.zw;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
  vec4 col = texture(u_tex, uv);
  if (u_useMask == 1) {
    vec2 muv = (v_maskUv - u_maskCrop.xy) / u_maskCrop.zw;
    if (muv.x < 0.0 || muv.x > 1.0 || muv.y < 0.0 || muv.y > 1.0) discard;
    col.a *= smoothstep(0.06, 0.32, texture(u_maskTex, muv).a);
  }
  if (u_blush > 0.001) col.rgb = mix(col.rgb, vec3(1.0, 0.42, 0.52), min(cheek(u_cheeks.xy) + cheek(u_cheeks.zw), 1.0) * u_blush * 0.4);
  col.a *= u_alpha;
  if (col.a < 0.002) discard;
  outColor = vec4(col.rgb * col.a, col.a);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string) {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader');
    return sh;
}

function createProgram(gl: WebGL2RenderingContext) {
    const prog = gl.createProgram();
    gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, VS_SRC));
    gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'program');
    return prog;
}

function loadImage(url: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`${url} を読み込めませんでした`));
        img.src = url;
    });
}

function createTexture(gl: WebGL2RenderingContext, img: HTMLImageElement) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    return tex;
}

type Locs = Record<'a_pos' | 'a_uv' | 'a_maskUv', number>;

function buildGridMesh(gl: WebGL2RenderingContext, nx: number, ny: number, bbox: number[], locs: Locs) {
    // パーツの範囲より少し広く張る（変形して外へはみ出しても欠けない）
    const pad = 0.08;
    const x0 = clamp(bbox[0] - pad, 0, 1);
    const y0 = clamp(bbox[1] - pad, 0, 1);
    const x1 = clamp(bbox[2] + pad, 0, 1);
    const y1 = clamp(bbox[3] + pad, 0, 1);

    const numVerts = (nx + 1) * (ny + 1);
    const restUV = new Float32Array(numVerts * 2);
    let ptr = 0;
    for (let iy = 0; iy <= ny; iy++) {
        const v = lerp(y0, y1, iy / ny);
        for (let ix = 0; ix <= nx; ix++) {
            restUV[ptr++] = lerp(x0, x1, ix / nx);
            restUV[ptr++] = v;
        }
    }
    const indices: number[] = [];
    for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
            const a = iy * (nx + 1) + ix;
            const b = a + 1;
            const c = a + (nx + 1);
            const d = c + 1;
            indices.push(a, b, c, b, d, c);
        }
    }
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    // 頂点ごとに [画面上の位置 xy, 画像の座標 uv, マスクの座標 uv]
    const dynData = new Float32Array(numVerts * 6);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, dynData.byteLength, gl.DYNAMIC_DRAW);
    const stride = 6 * 4;
    gl.enableVertexAttribArray(locs.a_pos);
    gl.vertexAttribPointer(locs.a_pos, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(locs.a_uv);
    gl.vertexAttribPointer(locs.a_uv, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(locs.a_maskUv);
    gl.vertexAttribPointer(locs.a_maskUv, 2, gl.FLOAT, false, stride, 16);
    const ebo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, vbo, numVerts, indexCount: indices.length, restUV, dynData };
}

type Layer = LayerDef & {
    tex: WebGLTexture;
    crop: number[];
    maskTex: WebGLTexture | null;
    maskCrop: number[] | null;
    mesh: ReturnType<typeof buildGridMesh>;
};

export type HanakoPuppetOptions = {
    model: PuppetModel;
    rig: HanakoRig;
    /** パーツの id（ファイル名から拡張子を除いたもの）から、画像の URL を引く */
    textures: Record<string, string>;
    expression?: Expression;
    /** 絵がキャンバスに占める大きさ（2 でちょうど収まる） */
    fitScale?: number;
    /** 動いている間、毎コマ描く前に呼ぶ（dt は前のコマからの秒数）。口パクをここで決める */
    beforeFrame?: (dt: number) => void;
};

export class HanakoPuppet {
    readonly ready: Promise<void>;

    private canvas: HTMLCanvasElement;
    private gl: WebGL2RenderingContext;
    private program: WebGLProgram;
    private locs: Locs;
    private u: Record<
        'scale' | 'offset' | 'tex' | 'maskTex' | 'crop' | 'maskCrop' | 'useMask' | 'alpha' | 'aspect' | 'blush' | 'cheeks' | 'plushBlink' | 'plushEyes',
        WebGLUniformLocation | null
    >;
    private rig: HanakoRig;
    private model: ModelDef;
    private isHug: boolean;
    private fitScale: number;
    private beforeFrame?: (dt: number) => void;
    private aspect: number;
    private cosT: number;
    private sinT: number;
    private layers: Layer[] = [];
    private running = false;
    private loaded = false;
    private destroyed = false;
    private rafId = 0;
    private lastTime = 0;
    private prevAX = 0;
    private prevAY = 0;
    private prevAZ = 0;
    private cleanups: (() => void)[] = [];

    private st = {
        expression: 'closed' as Expression,
        targetAngleX: 0,
        targetAngleY: 0,
        targetAngleZ: 0,
        targetEyeX: 0,
        targetEyeY: 0,
        angleX: 0,
        angleY: 0,
        angleZ: 0,
        eyeX: 0,
        eyeY: 0,
        eyeL: 1,
        eyeR: 1,
        mouth: 0,
        breath: 0,
        /** しゃべっている度合い（0〜1）。手や音符の動きを、なめらかに出し入れする */
        talk: 0,
        /** 音波のバーを揺らす位相。しゃべると速く進む（速さを急に変えても、バーが跳ばない） */
        wavePhase: 0,
        /** 外から口の開き（0〜1）を決めるとき。null なら表情に任せる */
        externalMouth: null as number | null,
        mouseX: 0,
        mouseY: 0,
        mouseMoved: false,
        blinkTimer: 2.3,
        blinkPhase: -1,
        blinkDuration: 0.16,
        doubleBlinkPending: false,
        earTwitchTimer: 2.9,
        earTwitchTargetL: 0,
        earTwitchTargetR: 0,
        earTwitchDecayL: 0,
        earTwitchDecayR: 0,
        reactionTimer: 0,
        reactionType: null as Reaction | null,
        act: null as Act | null,
        actTime: 0,
        /** なでた量。たまると目を細めて喜び、手を止めると少しずつ減る */
        petEnergy: 0,
        petting: false,
        pet: 0,
        headX: 0,
        headY: 0,
        earFoldL: 0,
        earFoldR: 0,
        blush: 0,
        plushSquint: 0,
        plushBlinkTimer: 3.4,
    };

    private springs = {
        frontHairX: new Spring(76, 7.2),
        frontHairY: new Spring(92, 8.8),
        sideTailX: new Spring(38, 4.4),
        earL: new Spring(130, 8.8),
        earR: new Spring(138, 9.0),
        ahoge: new Spring(92, 4.0),
        leftArm: new Spring(64, 6.2),
        fxBounce: new Spring(110, 5.2),
        // クッションをぎゅっと抱く（hug）
        plushSquish: new Spring(90, 5.4),
        // 喜んだときに、体ごとぴょんと跳ねる（キャンバス上の高さ。上が正）
        hop: new Spring(150, 8.5),
    };

    /** WebGL2 が使えないときは例外を投げる */
    constructor(container: HTMLElement, options: HanakoPuppetOptions) {
        this.rig = options.rig;
        this.model = MODELS[options.model];
        this.isHug = options.model === 'hug';
        this.fitScale = options.fitScale ?? 1.92;
        this.beforeFrame = options.beforeFrame;
        this.st.expression = options.expression ?? 'closed';
        this.st.mouth = this.st.expression === 'happy' || this.st.expression === 'wink' ? 1 : 0;

        this.canvas = document.createElement('canvas');
        const gl = this.canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true });
        if (!gl) throw new Error('WebGL2 が使えません');
        this.gl = gl;
        this.canvas.style.cssText = 'display:block;width:100%;height:100%';
        container.append(this.canvas);
        this.cleanups.push(() => this.canvas.remove());

        this.program = createProgram(gl);
        this.locs = {
            a_pos: gl.getAttribLocation(this.program, 'a_pos'),
            a_uv: gl.getAttribLocation(this.program, 'a_uv'),
            a_maskUv: gl.getAttribLocation(this.program, 'a_maskUv'),
        };
        const uni = (name: string) => gl.getUniformLocation(this.program, name);
        this.u = {
            scale: uni('u_scale'),
            offset: uni('u_offset'),
            tex: uni('u_tex'),
            maskTex: uni('u_maskTex'),
            crop: uni('u_crop'),
            maskCrop: uni('u_maskCrop'),
            useMask: uni('u_useMask'),
            alpha: uni('u_alpha'),
            aspect: uni('u_aspect'),
            blush: uni('u_blush'),
            cheeks: uni('u_cheeks'),
            plushBlink: uni('u_plushBlink'),
            plushEyes: uni('u_plushEyes'),
        };

        this.aspect = this.rig.width / this.rig.height;
        this.cosT = Math.cos(this.rig.headTiltRad);
        this.sinT = Math.sin(this.rig.headTiltRad);

        // ページのどこにマウスがあっても、そちらを向く
        const onMove = (e: PointerEvent) => {
            const rect = this.canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            this.st.mouseX = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1.25, 1.25);
            this.st.mouseY = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1.25, 1.25);
            this.st.mouseMoved = true;
        };
        window.addEventListener('pointermove', onMove, { passive: true });
        this.cleanups.push(() => window.removeEventListener('pointermove', onMove));

        const ro = new ResizeObserver(() => this.resize());
        ro.observe(container);
        this.cleanups.push(() => ro.disconnect());

        this.ready = this.load(options.textures);
    }

    private async load(urls: Record<string, string>) {
        const gl = this.gl;
        const textures: Record<string, WebGLTexture> = {};
        await Promise.all(
            this.model.layers.map(async ({ id }) => {
                const url = urls[id];
                if (!url) throw new Error(`${id} の画像がありません`);
                textures[id] = createTexture(gl, await loadImage(url));
            }),
        );
        if (this.destroyed) return;
        this.layers = this.model.layers.map((def) => {
            const info = this.rig.layers[def.id];
            return {
                ...def,
                tex: textures[def.id],
                crop: info.crop,
                maskTex: def.maskId ? textures[def.maskId] : null,
                maskCrop: def.maskId ? this.rig.layers[def.maskId].crop : null,
                mesh: buildGridMesh(gl, def.gridX, def.gridY, info.bbox, this.locs),
            };
        });
        this.loaded = true;
        this.resize();
        this.draw(0);
    }

    // ---- 外から操作する ----

    /** 動かす・止める。止めている間は最後の絵のまま */
    setRunning(running: boolean) {
        if (this.running === running || this.destroyed) return;
        this.running = running;
        cancelAnimationFrame(this.rafId);
        if (!running) return;
        this.lastTime = performance.now();
        const tick = (now: number) => {
            const dt = Math.min((now - this.lastTime) / 1000, 0.05);
            this.lastTime = now;
            this.beforeFrame?.(dt);
            this.draw(dt);
            this.rafId = requestAnimationFrame(tick);
        };
        this.rafId = requestAnimationFrame(tick);
    }

    setExpression(expr: Expression) {
        this.st.expression = expr;
    }

    /** 口の開き（0〜1）。音声に合わせて口パクさせるときに使う。null で表情に戻す */
    setMouthOpen(value: number | null) {
        this.st.externalMouth = value === null ? null : clamp(value, 0, 1);
    }

    triggerEarTwitch(left = true, right = true, power = 1.0) {
        if (left) {
            this.springs.earL.v += (Math.random() > 0.3 ? 1 : -1) * 5.8 * power;
            this.st.earTwitchDecayL = 0.28;
            this.st.earTwitchTargetL = 0.28 * power;
        }
        if (right) {
            this.springs.earR.v += (Math.random() > 0.3 ? -1 : 1) * 5.8 * power;
            this.st.earTwitchDecayR = 0.28;
            this.st.earTwitchTargetR = -0.28 * power;
        }
        this.springs.ahoge.v += (Math.random() > 0.5 ? 1 : -1) * 8.0 * power;
    }

    /** 喜ぶ（happy・hug）ときは、ぴょんと跳ねる */
    triggerReaction(type: Reaction = 'wave') {
        const joy = type !== 'wave';
        this.st.reactionType = type;
        this.st.reactionTimer = joy ? 1.1 : 0.85;
        this.triggerEarTwitch(true, true, joy ? 1.3 : 1.05);
        this.springs.leftArm.v += type === 'wave' ? 6.5 : 3.5;
        this.springs.plushSquish.v += type === 'hug' ? 7.5 : 3.5;
        this.springs.fxBounce.v += 6.2;
        // 跳ねている途中でもう一度押されたときは、上乗せしすぎない
        if (joy) this.springs.hop.v = Math.min(Math.max(this.springs.hop.v, 0) + 1.4, 2.0);
    }

    /** 仕草をする。喜んでいる途中や、なでられている間は何もしない */
    playAct(act: Act) {
        const st = this.st;
        if (!this.running || st.reactionTimer > 0 || st.petting) return;
        st.act = act;
        st.actTime = 0;
        if (act === 'greet') {
            this.springs.hop.v += 1.3;
            this.springs.fxBounce.v += 5;
            this.triggerEarTwitch(true, true, 1);
        } else if (act === 'tilt') {
            this.triggerEarTwitch(true, true, 0.7);
        }
    }

    /** うとうとしていたら、はっと起きる */
    wake() {
        const st = this.st;
        if (st.act !== 'doze' || st.actTime >= ACT_SECONDS.doze - DOZE_WAKE) return;
        st.actTime = ACT_SECONDS.doze - DOZE_WAKE;
        this.startle();
    }

    private startle() {
        this.springs.hop.v += 0.9;
        this.springs.fxBounce.v += 4;
        this.triggerEarTwitch(true, true, 1.2);
    }

    /** 頭をなでる。distance は手を動かした距離（絵の横幅を 1 とした値）。喜んでいれば true */
    stroke(distance: number) {
        this.st.petEnergy = Math.min(this.st.petEnergy + distance, 1.1);
        return this.st.petting;
    }

    /** 画面上の点が、頭（目より上）の高さにあるか */
    isHeadHeight(clientY: number) {
        const rect = this.canvas.getBoundingClientRect();
        const v = ((clientY - rect.top) / rect.height - 0.5) / (this.fitScale / 2) + 0.5;
        return v < 0.36;
    }

    /** 画面上の点（clientX / clientY）に、はなこが描かれているか */
    hitTest(clientX: number, clientY: number) {
        if (!this.loaded) return false;
        const rect = this.canvas.getBoundingClientRect();
        const px = Math.floor(((clientX - rect.left) / rect.width) * this.canvas.width);
        const py = Math.floor((1 - (clientY - rect.top) / rect.height) * this.canvas.height);
        if (px < 0 || py < 0 || px >= this.canvas.width || py >= this.canvas.height) return false;
        // 描いた直後なら、preserveDrawingBuffer なしでも画素を読める
        this.draw(0);
        const pixel = new Uint8Array(4);
        this.gl.readPixels(px, py, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixel);
        return pixel[3] > 64;
    }

    destroy() {
        this.destroyed = true;
        this.setRunning(false);
        for (const off of this.cleanups) off();
        this.cleanups = [];
        this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }

    private resize() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        // getBoundingClientRect は CSS の scale を含んでしまう（登場前は縮めている）ので、レイアウト上の大きさを使う
        const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
        const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
        if (this.canvas.width === w && this.canvas.height === h) return;
        this.canvas.width = w;
        this.canvas.height = h;
        this.gl.viewport(0, 0, w, h);
        // 大きさを変えるとキャンバスが消えるので、止めているときも描き直す
        if (!this.running) this.draw(0);
    }

    /** 仕草となでなでを進めて、いつもの姿勢に足す分を決める */
    private updatePose(dt: number): Pose {
        const st = this.st;
        const sp = this.springs;
        const pose = { ...REST_POSE };

        // なでなで。通りすぎただけでは反応しないよう、行き来して量がたまってから
        st.petEnergy = Math.max(0, st.petEnergy - dt * (st.petting ? 0.45 : 0.3));
        st.petting = st.petEnergy > (st.petting ? 0.25 : 0.8);
        st.pet = lerp(st.pet, st.petting ? 1 : 0, 1.0 - Math.exp(-6.0 * dt));
        if (st.petting || st.reactionTimer > 0) st.act = null;

        if (st.act) {
            const before = st.actTime;
            const now = (st.actTime += dt);
            const end = ACT_SECONDS[st.act];
            // 入りと終わりをなめらかにする
            const e = smoothstep(0, 0.35, now) * (1.0 - smoothstep(end - 0.45, end, now));
            const passed = (at: number) => before < at && now >= at;
            if (st.act === 'greet') {
                pose.z = 12 * e;
                pose.x = -5 * e;
                pose.eyeR = now > 0.3 && now < 1.25 ? 0 : 1;
                pose.blush = 0.6 * e;
                pose.follow = 1 - 0.6 * e;
            } else if (st.act === 'tilt') {
                pose.z = -17 * e;
                pose.headX = -0.006 * e;
                pose.y = 5 * e;
                pose.eyeL = pose.eyeR = 1 + 0.1 * e;
                pose.ears = -0.07 * e;
                pose.follow = 1 - 0.7 * e;
            } else if (st.act === 'nuzzle') {
                const rub = Math.sin(now * 9.5);
                pose.z = (-9 + rub * 5) * e;
                pose.headX = (-0.006 + rub * 0.007) * e;
                pose.headY = (0.012 + Math.abs(rub) * 0.003) * e;
                pose.eyeL = pose.eyeR = e > 0.3 ? 0 : 1;
                pose.ears = 0.12 * e;
                pose.blush = e;
                pose.plushSquint = e;
                pose.follow = 1 - 0.85 * e;
                sp.plushSquish.v += Math.max(0, rub) * e * dt * 26;
            } else if (st.act === 'bop') {
                // 1拍 0.5 秒で、左右に揺れながら小さくうなずく
                const beat = now * Math.PI * 2;
                pose.z = Math.sin(beat) * 13 * e;
                pose.headX = Math.sin(beat) * 0.005 * e;
                pose.headY = Math.abs(Math.cos(beat)) * 0.007 * e;
                pose.eyeL = pose.eyeR = e > 0.3 ? 0 : 1;
                pose.blush = 0.5 * e;
                pose.follow = 1 - 0.8 * e;
                for (const at of [0.25, 0.75, 1.25, 1.75]) {
                    if (!passed(at)) continue;
                    sp.hop.v += 0.4;
                    sp.fxBounce.v += 4;
                    sp.ahoge.v += 2;
                }
            } else {
                const wakeAt = end - DOZE_WAKE;
                if (now < wakeAt) {
                    // まぶたが重くなり、こくり、こくりと頭が下がっていく
                    const sleepy = smoothstep(0, 1.0, now);
                    const nod = 0.5 - 0.5 * Math.cos(Math.max(0, now - 0.5) * 4.2);
                    pose.z = -7 * sleepy - 5 * nod * sleepy;
                    pose.y = -14 * sleepy;
                    pose.headY = (0.008 + nod * 0.013) * sleepy;
                    pose.eyeL = pose.eyeR = lerp(1, 0.5, sleepy) * (now > 0.9 ? 0 : 1);
                    pose.ears = 0.14 * sleepy;
                    pose.follow = 1 - sleepy;
                } else {
                    if (passed(wakeAt)) this.startle();
                    const wide = 1.0 - smoothstep(wakeAt + 0.45, end, now);
                    pose.eyeL = pose.eyeR = 1 + 0.16 * wide;
                    pose.y = 9 * wide;
                    pose.headY = -0.006 * wide;
                    pose.ears = -0.1 * wide;
                    pose.blush = 0.6 * wide;
                    pose.follow = 1 - wide;
                }
            }
            if (now >= end) st.act = null;
        }

        if (st.pet > 0.001) {
            // 手のほうへ頭を寄せて、耳を寝かせる
            pose.z += st.mouseX * 9 * st.pet;
            pose.headX += st.mouseX * 0.006 * st.pet;
            pose.headY += 0.007 * st.pet;
            if (st.petting) pose.eyeL = pose.eyeR = 0;
            pose.ears = lerp(pose.ears, 0.2, st.pet);
            pose.blush = Math.max(pose.blush, st.pet);
            pose.follow *= 1 - 0.8 * st.pet;
        }
        if (st.reactionTimer > 0 && st.reactionType === 'hug') {
            pose.headY += 0.008;
            pose.blush = 1;
            pose.plushSquint = 1;
        }
        return pose;
    }

    // ---- メッシュの変形 ----
    private deformLayer(layer: Layer, t: number) {
        const { restUV, dynData, numVerts } = layer.mesh;
        const ASPECT = this.aspect;
        const INV_ASPECT = 1 / ASPECT;
        const COS_T = this.cosT;
        const SIN_T = this.sinT;
        const P = this.rig.pivots;
        const st = this.st;
        const sp = this.springs;

        const ax = st.angleX / 30.0;
        const ay = st.angleY / 30.0;
        const azRad = (st.angleZ * Math.PI) / 180.0;
        const br = st.breath;

        const rotateAspect = (x: number, y: number, px: number, py: number, rad: number): [number, number] => {
            if (Math.abs(rad) < 1e-6) return [x, y];
            const c = Math.cos(rad);
            const s = Math.sin(rad);
            const dx = (x - px) * ASPECT;
            const dy = y - py;
            return [px + (dx * c - dy * s) * INV_ASPECT, py + (dx * s + dy * c)];
        };
        // 顔の傾きに沿った座標（目や口を、顔の向きのまま縦に潰すため）
        const toTiltedLocal = (x: number, y: number, cx: number, cy: number): [number, number] => {
            const dx = (x - cx) * ASPECT;
            const dy = y - cy;
            return [dx * COS_T + dy * SIN_T, -dx * SIN_T + dy * COS_T];
        };
        const fromTiltedLocal = (lx: number, ly: number, cx: number, cy: number): [number, number] => {
            const dx = lx * COS_T - ly * SIN_T;
            const dy = lx * SIN_T + ly * COS_T;
            return [cx + dx * INV_ASPECT, cy + dy];
        };

        const bodySwayX = ax * 0.011;
        const bodyBreathY = -br * 0.009;
        const headBaseRoll = azRad * 0.58;
        const bodyRoll = azRad * 0.14;

        const fhX = sp.frontHairX.x;
        const fhY = sp.frontHairY.x;
        const tailX = sp.sideTailX.x;
        const earLRot = clamp(sp.earL.x, -0.24, 0.24);
        const earRRot = clamp(sp.earR.x, -0.24, 0.24);
        const ahogeRot = clamp(sp.ahoge.x, -0.34, 0.34);
        const armSwing = clamp(sp.leftArm.x, -0.2, 0.2);
        const fxPop = sp.fxBounce.x;
        const talk = st.talk;
        // 声の大きさの代わり（音波やスピーカーを、口の開きに合わせて大きくする）
        const voice = st.mouth * talk;
        const squish = clamp(sp.plushSquish.x, -0.45, 0.45);
        const isHug = this.isHug;

        // 首の付け根。胴体の呼吸・揺れについていく（首と襟の間にすき間が出ない）
        const neckUpperW = 1.0 - smoothstep(0.55, 0.98, P.neck[1]);
        let neckPivX = P.neck[0] + bodySwayX * neckUpperW;
        let neckPivY = P.neck[1] + bodyBreathY - ay * 0.005 * neckUpperW;
        [neckPivX, neckPivY] = rotateAspect(neckPivX, neckPivY, 0.48, 0.96, bodyRoll * neckUpperW);
        const neckDeltaX = neckPivX - P.neck[0];
        const neckDeltaY = neckPivY - P.neck[1];

        // 頭に乗っているパーツの共通の動き（首振りの遠近と、首を軸にした傾き）
        const applyHeadBase = (u: number, v: number, depth: number, foreshorten: number): [number, number] => {
            let x = u;
            let y = v;
            const dxH = x - P.head[0];
            const dyH = y - P.head[1];
            x = P.head[0] + dxH * (1.0 - Math.abs(ax) * foreshorten);
            y = P.head[1] + dyH * (1.0 - Math.abs(ay) * foreshorten * 0.7);
            x += dxH * (ay * (y - P.head[1]) * 0.14);
            y += dyH * (ax * (x - P.head[0]) * 0.08);
            x += ax * depth * 0.0135 + ax * 0.0055 + neckDeltaX + st.headX;
            y += -ay * depth * 0.0105 - ay * 0.0045 + neckDeltaY + st.headY;
            return rotateAspect(x, y, neckPivX, neckPivY, headBaseRoll);
        };

        const g = layer.group;
        for (let i = 0; i < numVerts; i++) {
            const u = restUV[i * 2];
            const v = restUV[i * 2 + 1];
            let x = u;
            let y = v;
            let texU = u;
            let texV = v;

            if (g === 'body') {
                const anchor = 1.0 - smoothstep(0.86, 0.995, v);
                const chestDist = Math.hypot((u - P.chest[0]) * 1.1, (v - P.chest[1]) * 1.3);
                const chestInflate = Math.exp(-chestDist * chestDist * 6.0) * br;
                x += (u - P.chest[0]) * chestInflate * 0.025 * anchor;
                y += bodyBreathY * anchor - chestInflate * 0.007 * anchor;
                const upperW = 1.0 - smoothstep(0.55, 0.98, v);
                x += bodySwayX * upperW;
                y -= ay * 0.005 * upperW;
                if (isHug) {
                    // 抱えたクッションを、呼吸に合わせてふにっと、喜ぶとぎゅっと潰す
                    const pdx = u - P.plushie[0];
                    const pdy = v - P.plushie[1];
                    const pDist = Math.hypot(pdx * 1.3, pdy * 1.6);
                    const pWeight = Math.exp(-pDist * pDist * 9.0);
                    const hugPulse = squish * 0.095 + Math.sin(t * 1.9 + 0.5) * 0.014 * br;
                    x += pdx * hugPulse * pWeight;
                    y -= pdy * hugPulse * 0.85 * pWeight + hugPulse * 0.018 * pWeight;
                } else {
                    // 右手のにぎりこぶしを小さく弾ませる
                    const fistMask = smoothstep(0.5, 0.65, u) * smoothstep(0.52, 0.72, v) * (1.0 - smoothstep(0.84, 0.94, v));
                    y += Math.sin(t * 2.2) * 0.003 * fistMask;
                }
                [x, y] = rotateAspect(x, y, 0.48, 0.96, bodyRoll * upperW);
            } else if (g === 'back_hair') {
                [x, y] = applyHeadBase(u, v, layer.depth, 0.035);
                // 右のサイドテールは、ばねで遅れてなびく
                const tailMask = smoothstep(0.56, 0.72, u) * smoothstep(0.32, 0.54, v);
                const tailLen = clamp((v - 0.32) / 0.56, 0, 1.35);
                const tailBreeze = Math.sin(t * 2.0 + v * 4.5) * 0.0065;
                x += (tailX * 0.068 + tailBreeze) * tailMask * tailLen * tailLen;
                y += Math.abs(tailX) * 0.007 * tailMask * tailLen;
                // 左下の髪先も、やわらかく揺らす（hug は髪先が長く、下まで巻いている）
                const leftHairMask = isHug
                    ? (1.0 - smoothstep(0.32, 0.6, u)) * smoothstep(0.48, 0.82, v)
                    : (1.0 - smoothstep(0.28, 0.48, u)) * smoothstep(0.45, 0.7, v);
                x += (tailX * (isHug ? 0.038 : 0.03) + Math.sin(t * 2.3 + v * 5.0) * (isHug ? 0.0045 : 0.0035)) * leftHairMask;
            } else if (g === 'ear_left' || g === 'ear_right') {
                const isL = g === 'ear_left';
                const piv = isL ? P.earLeft : P.earRight;
                const moodRot = isL ? -st.earFoldL : st.earFoldR;
                const [ex0, ey0] = rotateAspect(u, v, piv[0], piv[1], (isL ? earLRot : earRRot) + moodRot);
                [x, y] = applyHeadBase(ex0, ey0, layer.depth, 0.035);
            } else if (g === 'ahoge') {
                const idleBob = Math.sin(t * 3.2) * 0.055;
                const [ax0, ay0] = rotateAspect(u, v, P.ahoge[0], P.ahoge[1], ahogeRot + idleBob);
                [x, y] = applyHeadBase(ax0, ay0, layer.depth, 0.025);
            } else if (g === 'face') {
                [x, y] = applyHeadBase(u, v, layer.depth, 0.055);
            } else if (g === 'eye_L' || g === 'eye_R' || g === 'iris_L' || g === 'iris_R') {
                const isL = g === 'eye_L' || g === 'iris_L';
                const ec = isL ? P.eyeLeft : P.eyeRight;
                const open = isL ? st.eyeL : st.eyeR;
                let [lx, ly] = toTiltedLocal(u, v, ec[0], ec[1]);
                // 奥側の目は、横を向くと少し細く見える
                const farCompress = isL ? Math.max(0, -ax) : Math.max(0, ax);
                lx *= 1.0 - farCompress * 0.08;
                ly = 0.011 + (ly - 0.011) * lerp(0.15, 1.0, clamp(open, 0, 1.2));
                if (g === 'iris_L' || g === 'iris_R') {
                    // 瞳は、貼る画像の側をずらして視線を動かす（マスクの白目は動かさない）
                    const [lu, lv] = toTiltedLocal(u, v, ec[0], ec[1]);
                    const gaze = this.model.gaze;
                    const gazeY = st.eyeY * (st.eyeY > 0 ? gaze.up : gaze.down);
                    [texU, texV] = fromTiltedLocal(lu - st.eyeX * gaze.x, lv + gazeY, ec[0], ec[1]);
                }
                [x, y] = applyHeadBase(...fromTiltedLocal(lx, ly, ec[0], ec[1]), layer.depth, 0.052);
            } else if (g === 'closed_L' || g === 'closed_R') {
                const isL = g === 'closed_L';
                const ec = isL ? P.eyeLeft : P.eyeRight;
                const open = isL ? st.eyeL : st.eyeR;
                const [lx, ly] = toTiltedLocal(u, v, ec[0], ec[1]);
                [x, y] = applyHeadBase(...fromTiltedLocal(lx, ly + (1.0 - open) * 0.002 + this.model.closedEyeDrop, ec[0], ec[1]), layer.depth, 0.052);
            } else if (g === 'mouth_closed' || g === 'mouth_open') {
                const mc = P.mouth;
                let [lx, ly] = toTiltedLocal(u, v, mc[0], mc[1]);
                if (g === 'mouth_open') {
                    lx *= lerp(0.84, this.model.mouthOpen.x, st.mouth);
                    ly *= lerp(0.28, this.model.mouthOpen.y, st.mouth);
                } else {
                    ly *= lerp(1.0, 0.72, st.mouth);
                }
                [x, y] = applyHeadBase(...fromTiltedLocal(lx, ly, mc[0], mc[1]), layer.depth, 0.052);
            } else if (g === 'front_hair') {
                [x, y] = applyHeadBase(u, v, layer.depth, 0.045);
                const bangBend = smoothstep(0.16, 0.44, v);
                const curlLower = smoothstep(0.42, 0.68, v);
                const breeze = Math.sin(t * 2.3 + u * 5.5) * 0.0028;
                x += (fhX * 0.03 + breeze) * (bangBend * 0.5 + curlLower * 1.1);
                y += fhY * 0.011 * bangBend;
            } else if (g === 'left_arm') {
                // 口元に添えた左手。呼吸についていき、しゃべっている間はゆっくり大きめに揺れる。
                // 口パクの1文字ごとに入り切りすると、けいれんしているように見えるので、talk でなめらかに出し入れする
                const wave =
                    st.reactionType === 'wave' && st.reactionTimer > 0
                        ? Math.sin(t * 15.0) * 0.065 * smoothstep(0, 0.25, st.reactionTimer)
                        : 0;
                const idleArm = Math.sin(t * 1.85 + 0.6) * 0.018;
                const talkGesture = (Math.sin(t * 3.4) * 0.022 + 0.012) * talk;
                [x, y] = rotateAspect(u, v, P.leftArm[0], P.leftArm[1], armSwing * 0.35 + idleArm + wave + talkGesture);
                x += bodySwayX * 0.85;
                y += bodyBreathY * 0.95 - ay * 0.004;
                [x, y] = rotateAspect(x, y, 0.48, 0.96, bodyRoll * 0.75);
            } else if (g === 'fx_left' || g === 'fx_right') {
                // 「！」と音符。ふわふわ浮かび、しゃべっている間は弾む
                const isL = g === 'fx_left';
                const piv = isL ? P.fxLeft : P.fxRight;
                const bobY = Math.sin(t * (isL ? 3.2 : 2.7) + (isL ? 0 : 1.4)) * 0.009;
                const bobRot = Math.sin(t * (isL ? 2.5 : 2.2) + (isL ? 0.5 : 2.0)) * 0.09;
                const talkPulse = Math.sin(t * 6.0 + (isL ? 0 : 1.6)) * 0.05 * talk;
                const sc = 1.0 + clamp(fxPop * 0.06 + talkPulse, -0.1, 0.24);
                [x, y] = rotateAspect(piv[0] + (u - piv[0]) * sc, piv[1] + (v - piv[1]) * sc, piv[0], piv[1], bobRot);
                x += ax * 0.01;
                y += bobY - ay * 0.008 + bodyBreathY * 0.6;
            } else if (g === 'fx_chat_tl' || g === 'fx_chat_br') {
                // チャットの吹き出し。ふわふわ浮かび、しゃべると少しふくらむ
                const isTL = g === 'fx_chat_tl';
                const piv = isTL ? P.fxChatTL : P.fxChatBR;
                const bobY = Math.sin(t * (isTL ? 2.4 : 2.1) + (isTL ? 0.2 : 2.5)) * 0.0085;
                const bobRot = Math.sin(t * (isTL ? 1.8 : 1.6) + (isTL ? 0 : 1.7)) * 0.055;
                const sc = 1.0 + clamp(fxPop * 0.045 + voice * 0.04, -0.06, 0.16);
                [x, y] = rotateAspect(piv[0] + (u - piv[0]) * sc, piv[1] + (v - piv[1]) * sc, piv[0], piv[1], bobRot);
                x += ax * 0.011;
                y += bobY - ay * 0.008 + bodyBreathY * 0.5;
            } else if (g === 'fx_wave_l' || g === 'fx_wave_br') {
                // 音波のバー。横の位置ごとに位相をずらして伸び縮みさせ、しゃべると速く大きく動く
                const isL = g === 'fx_wave_l';
                const piv = isL ? P.fxWaveL : P.fxWaveBR;
                const bobY = Math.sin(t * 2.6 + (isL ? 1.1 : 3.2)) * 0.006;
                const phase = (u - piv[0]) * 52.0 + st.wavePhase + (isL ? 0 : 2.1);
                const eq = lerp(0.075, 0.14, talk) + voice * 0.34;
                const barScaleY = 1.0 + Math.sin(phase) * eq + fxPop * 0.05;
                x = u + ax * 0.011;
                y = piv[1] + (v - piv[1]) * barScaleY + bobY - ay * 0.007 + bodyBreathY * 0.5;
            } else if (g === 'fx_speaker_r') {
                // スピーカー。しゃべっている間は、声に合わせてふくらんで小さく揺れる
                const piv = P.fxSpeakerR;
                const bobY = Math.sin(t * 2.3 + 0.9) * 0.0075;
                const pulse = Math.sin(t * 9.0) * 0.03 * talk * (0.4 + voice);
                const sc = 1.0 + clamp(fxPop * 0.055 + voice * 0.1 + pulse, -0.08, 0.22);
                const rot = Math.sin(t * 2.0 + 1.1) * 0.05 + pulse * 0.6;
                [x, y] = rotateAspect(piv[0] + (u - piv[0]) * sc, piv[1] + (v - piv[1]) * sc, piv[0], piv[1], rot);
                x += ax * 0.012;
                y += bobY - ay * 0.008 + bodyBreathY * 0.5;
            } else if (g === 'fx_sparkle_r') {
                // キラキラ。またたきながら、くるっと揺れる
                const piv = P.fxSparkleR;
                const twinkle = 1.0 + Math.sin(t * 4.8) * 0.18 + clamp(fxPop * 0.08, -0.1, 0.25);
                const spin = Math.sin(t * 2.2) * 0.24;
                [x, y] = rotateAspect(piv[0] + (u - piv[0]) * twinkle, piv[1] + (v - piv[1]) * twinkle, piv[0], piv[1], spin);
                x += ax * 0.013;
                y += Math.sin(t * 3.1) * 0.006 - ay * 0.008;
            } else if (g === 'fx_rings') {
                // クッションと袖のまわりを回る光の帯と玉。ゆらゆら漂う
                x = u + Math.sin(t * 1.7 + v * 6.0) * 0.0055 + bodySwayX * 0.8 + ax * 0.008;
                y = v + Math.cos(t * 1.9 + u * 5.0) * 0.0065 + bodyBreathY * 0.85 - ay * 0.005;
            }

            const o = i * 6;
            dynData[o] = x;
            dynData[o + 1] = y;
            dynData[o + 2] = texU;
            dynData[o + 3] = texV;
            dynData[o + 4] = u;
            dynData[o + 5] = v;
        }
    }

    private layerAlpha(g: Group) {
        const st = this.st;
        if (g === 'eye_L' || g === 'iris_L') return smoothstep(0.08, 0.32, st.eyeL);
        if (g === 'eye_R' || g === 'iris_R') return smoothstep(0.08, 0.32, st.eyeR);
        if (g === 'closed_L') return 1.0 - smoothstep(0.06, 0.34, st.eyeL);
        if (g === 'closed_R') return 1.0 - smoothstep(0.06, 0.34, st.eyeR);
        if (g === 'mouth_closed') return 1.0 - smoothstep(0.1, 0.42, st.mouth);
        if (g === 'mouth_open') return smoothstep(0.08, 0.38, st.mouth);
        return 1.0;
    }

    // ---- 1コマ進めて描く。dt = 0 なら今の姿勢のまま描き直す ----
    private draw(dt: number) {
        if (!this.loaded || this.destroyed) return;
        const t = performance.now() / 1000;
        const st = this.st;
        const sp = this.springs;

        st.breath = Math.sin(t * 1.9) * 0.5 + 0.5;

        // マウスを動かしていなければ、ゆっくり見回す
        const pose = this.updatePose(dt);
        const mx = (st.mouseMoved ? st.mouseX : Math.sin(t * 0.65) * 0.35) * pose.follow;
        const my = (st.mouseMoved ? st.mouseY : Math.sin(t * 0.48) * 0.22) * pose.follow;
        st.targetAngleX = clamp(mx * 20 + pose.x, -28, 28);
        st.targetAngleY = clamp(-my * 16 + pose.y, -24, 24);
        st.targetAngleZ = clamp(mx * -7.5 + Math.sin(t * 0.95) * 2.2 + pose.z, -22, 22);
        st.targetEyeX = clamp(mx * 0.88, -1, 1);
        st.targetEyeY = clamp(-my * 0.78, -1, 1);

        let baseEyeL = 1.0;
        let baseEyeR = 1.0;
        let baseMouth = 1.0;
        if (st.expression === 'smile') {
            baseEyeL = 0.0;
            baseEyeR = 0.0;
            baseMouth = 0.0;
        } else if (st.expression === 'closed') {
            baseMouth = 0.0;
        } else if (st.expression === 'wink') {
            baseEyeR = 0.0;
            st.targetAngleZ += 5.0;
        } else if (st.expression === 'talk') {
            baseMouth = clamp(Math.sin(t * 9.8) * 0.55 + Math.sin(t * 14.5) * 0.3 + Math.sin(t * 5.4) * 0.25, 0, 1);
        }

        baseEyeL *= pose.eyeL;
        baseEyeR *= pose.eyeR;

        if (st.reactionTimer > 0) {
            st.reactionTimer = Math.max(0, st.reactionTimer - dt);
            baseEyeL = st.reactionType === 'wave' ? 1.0 : 0.0;
            baseEyeR = 0.0;
            // 抱きしめるときは、口を閉じてにっこり
            baseMouth = st.reactionType === 'hug' ? 0.0 : 1.0;
        }
        if (st.externalMouth !== null) baseMouth = st.externalMouth;

        // まばたき（ときどき2回続けて）
        let blinkMult = 1.0;
        if (st.blinkPhase < 0) {
            st.blinkTimer -= dt;
            if (st.blinkTimer <= 0) {
                st.blinkPhase = 0;
                st.blinkDuration = 0.14 + Math.random() * 0.06;
                st.doubleBlinkPending = Math.random() < 0.24;
            }
        } else {
            st.blinkPhase += dt / st.blinkDuration;
            if (st.blinkPhase >= 1.0) {
                st.blinkPhase = -1;
                st.blinkTimer = st.doubleBlinkPending ? 0.09 : 2.4 + Math.random() * 3.2;
                st.doubleBlinkPending = false;
            } else {
                const p = st.blinkPhase;
                blinkMult = p < 0.42 ? 1.0 - smoothstep(0.0, 0.42, p) : smoothstep(0.42, 1.0, p);
            }
        }

        // ときどき耳がぴくっと動く
        st.earTwitchTimer -= dt;
        if (st.earTwitchTimer <= 0) {
            const r = Math.random();
            if (r < 0.4) this.triggerEarTwitch(true, false, 0.85);
            else if (r < 0.8) this.triggerEarTwitch(false, true, 0.85);
            else this.triggerEarTwitch(true, true, 0.95);
            st.earTwitchTimer = 2.6 + Math.random() * 4.2;
        }
        if (st.earTwitchDecayL > 0) st.earTwitchDecayL = Math.max(0, st.earTwitchDecayL - dt);
        else st.earTwitchTargetL = 0;
        if (st.earTwitchDecayR > 0) st.earTwitchDecayR = Math.max(0, st.earTwitchDecayR - dt);
        else st.earTwitchTargetR = 0;

        const smoothK = 1.0 - Math.exp(-9.0 * dt);
        const eyeK = 1.0 - Math.exp(-16.0 * dt);
        const lidK = 1.0 - Math.exp(-28.0 * dt);
        const mouthK = 1.0 - Math.exp(-20.0 * dt);
        st.angleX = lerp(st.angleX, st.targetAngleX, smoothK);
        st.angleY = lerp(st.angleY, st.targetAngleY, smoothK);
        st.angleZ = lerp(st.angleZ, st.targetAngleZ, smoothK);
        // 斜めを見るときも、上下左右の最大の幅を超えないよう、楕円の内側に収める
        const gazeLen = Math.hypot(st.targetEyeX, st.targetEyeY);
        if (gazeLen > 1) {
            st.targetEyeX /= gazeLen;
            st.targetEyeY /= gazeLen;
        }
        st.eyeX = lerp(st.eyeX, st.targetEyeX, eyeK);
        st.eyeY = lerp(st.eyeY, st.targetEyeY, eyeK);
        st.eyeL = lerp(st.eyeL, baseEyeL * blinkMult, lidK);
        st.eyeR = lerp(st.eyeR, baseEyeR * blinkMult, lidK);
        st.mouth = lerp(st.mouth, baseMouth, mouthK);

        // にっこりしたときや、抱きしめて喜ぶときは、耳を少し外へ開く
        let earL = pose.ears;
        let earR = pose.ears;
        if (st.expression === 'smile' || (st.reactionType === 'hug' && st.reactionTimer > 0)) earL = earR = 0.1;
        if (st.expression === 'wink') {
            earL = -0.05;
            earR = -0.12;
        }
        const poseK = 1.0 - Math.exp(-14.0 * dt);
        st.earFoldL = lerp(st.earFoldL, earL, poseK);
        st.earFoldR = lerp(st.earFoldR, earR, poseK);
        st.headX = lerp(st.headX, pose.headX, poseK);
        st.headY = lerp(st.headY, pose.headY, poseK);
        st.blush = lerp(st.blush, pose.blush, 1.0 - Math.exp(-5.0 * dt));

        // クッションの顔も、はなことは別のタイミングでまばたきする
        st.plushBlinkTimer -= dt;
        if (st.plushBlinkTimer <= 0) st.plushBlinkTimer = 3.2 + Math.random() * 3.5;
        const plushTarget = st.plushBlinkTimer < 0.13 ? 1 : pose.plushSquint * 0.75;
        st.plushSquint = lerp(st.plushSquint, plushTarget, 1.0 - Math.exp(-22.0 * dt));
        // 読み上げの間（外から口を動かしている間）は、ずっとしゃべっているものとする
        const talking = st.expression === 'talk' || st.externalMouth !== null;
        st.talk = lerp(st.talk, talking ? 1 : 0, 1.0 - Math.exp(-3.0 * dt));
        st.wavePhase += dt * lerp(4.2, 11.0, st.talk);

        // 首を振った速さで、髪・耳・アホ毛をばねで揺らす
        const inv = 1 / Math.max(dt, 0.001);
        const velX = dt > 0 ? ((st.angleX - this.prevAX) * inv) / 30.0 : 0;
        const velY = dt > 0 ? ((st.angleY - this.prevAY) * inv) / 30.0 : 0;
        const velZ = dt > 0 ? ((st.angleZ - this.prevAZ) * inv) / 25.0 : 0;
        this.prevAX = st.angleX;
        this.prevAY = st.angleY;
        this.prevAZ = st.angleZ;
        const tiltPull = Math.sin((st.angleZ * Math.PI) / 180.0);
        sp.frontHairX.step(-tiltPull * 0.55, dt, (-velX * 0.45 - velZ * 0.55) * dt * 18);
        sp.frontHairY.step(st.angleY * 0.012, dt, -velY * 0.35 * dt * 14);
        sp.sideTailX.step(-tiltPull * 1.25, dt, (-velX * 0.72 - velZ * 0.95) * dt * 22);
        sp.earL.step(st.earTwitchTargetL + tiltPull * 0.14, dt, (-velZ * 0.45 + velY * 0.25) * dt * 10);
        sp.earR.step(st.earTwitchTargetR + tiltPull * 0.14, dt, (-velZ * 0.45 - velY * 0.25) * dt * 10);
        sp.ahoge.step(-tiltPull * 0.38, dt, (-velX * 0.9 - velZ * 1.25) * dt * 22);
        sp.leftArm.step(tiltPull * 0.18, dt, -velX * 0.25 * dt * 10);
        sp.fxBounce.step(0, dt, 0);
        sp.plushSquish.step(0, dt, 0);
        sp.hop.step(0, dt, 0);

        // ---- 描画 ----
        const gl = this.gl;
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.program);

        // 絵の縦横比を保ったまま、キャンバスに収める
        const viewAspect = this.canvas.width / Math.max(this.canvas.height, 1);
        const fit = this.fitScale;
        let scaleY = fit;
        let scaleX = (scaleY * this.aspect) / viewAspect;
        if (scaleX > fit) {
            scaleY *= fit / scaleX;
            scaleX = fit;
        }
        // 跳ねる勢いで縦に伸び、着地で潰れる。下端は動かさない
        const stretch = this.isHug ? 1.0 + clamp(sp.hop.v * 0.028, -0.035, 0.035) : 1.0;
        gl.uniform2f(this.u.scale, scaleX * (2.0 - stretch), scaleY * stretch);
        gl.uniform2f(this.u.offset, 0, sp.hop.x + 0.45 * scaleY * (stretch - 1.0));
        gl.uniform1f(this.u.aspect, this.aspect);
        gl.uniform4fv(this.u.cheeks, this.model.cheeks);
        gl.uniform4fv(this.u.plushEyes, this.model.plushEyes ?? [0, 0, 0, 0]);
        gl.uniform1i(this.u.tex, 0);
        gl.uniform1i(this.u.maskTex, 1);

        for (const layer of this.layers) {
            const alpha = this.layerAlpha(layer.group);
            if (alpha <= 0.002) continue;
            this.deformLayer(layer, t);

            gl.bindVertexArray(layer.mesh.vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, layer.mesh.vbo);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, layer.mesh.dynData);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, layer.tex);
            gl.uniform4fv(this.u.crop, layer.crop);
            if (layer.maskTex && layer.maskCrop) {
                gl.activeTexture(gl.TEXTURE1);
                gl.bindTexture(gl.TEXTURE_2D, layer.maskTex);
                gl.uniform4fv(this.u.maskCrop, layer.maskCrop);
                gl.uniform1i(this.u.useMask, 1);
            } else {
                gl.uniform1i(this.u.useMask, 0);
            }
            gl.uniform1f(this.u.alpha, alpha);
            gl.uniform1f(this.u.blush, layer.group === 'face' ? st.blush : 0);
            gl.uniform1f(this.u.plushBlink, layer.group === 'body' && this.model.plushEyes ? st.plushSquint : 0);
            gl.drawElements(gl.TRIANGLES, layer.mesh.indexCount, gl.UNSIGNED_SHORT, 0);
        }
        gl.bindVertexArray(null);
    }
}
