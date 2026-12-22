// 読み上げる文から、口パクの開き方を1文字ずつ決める（音声を鳴らさないデモ用）。
// かなは母音で開き方を変える（あ が大きく、い・う は小さい）。漢字などは読みがわからないので、ばらつかせる

const VOWEL_ROWS = [
    { open: 1.0, kana: 'あかさたなはまやらわがざだばぱぁゃゎ' },
    { open: 0.4, kana: 'いきしちにひみりぎじぢびぴぃ' },
    { open: 0.45, kana: 'うくすつぬふむゆるぐずづぶぷぅゅゔ' },
    { open: 0.7, kana: 'えけせてねへめれげぜでべぺぇ' },
    { open: 0.8, kana: 'おこそとのほもよろをごぞどぼぽぉょ' },
];
const OPEN_BY_KANA = new Map<string, number>();
for (const { open, kana } of VOWEL_ROWS) for (const k of kana) OPEN_BY_KANA.set(k, open);

// 口を閉じる文字（句読点や記号）と、ほとんど開かない文字
const CLOSED = /[\s、。，．,.!?！？…・「」『』（）()【】♪〜~―\-]/;
const HUMMED = /[んっ]/;
// 前の音を伸ばす
const LONG = 'ー';

/** 1文字ずつの口の開き（0〜1） */
export const mouthShapes = (text: string): number[] => {
    const shapes: number[] = [];
    for (const ch of text) {
        // カタカナはひらがなに直して引く
        const code = ch.charCodeAt(0);
        const kana = code >= 0x30a1 && code <= 0x30f6 ? String.fromCharCode(code - 0x60) : ch;
        let open: number;
        if (kana === LONG) open = shapes.at(-1) ?? 0.6;
        else if (CLOSED.test(kana)) open = 0;
        else if (HUMMED.test(kana)) open = 0.15;
        else open = OPEN_BY_KANA.get(kana) ?? 0.55 + Math.random() * 0.4;
        shapes.push(open);
    }
    return shapes;
};
