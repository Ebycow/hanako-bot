// パペットのはなこを、クリックすると喜ぶようにする。ハートの見た目は styles/components/puppet.css。
// はなこが描かれている所だけで反応し、透明な所は無視する（当たり判定は HanakoPuppet.hitTest）
import type { HanakoPuppet, Reaction } from './hanako-puppet';

const HEART_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.2 0 3.6 1.2 5.4 3.2 1.8-2 3.2-3.2 5.4-3.2 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z" fill="currentColor"></path></svg>';

type Options = {
    /** まだ作っていなければ null */
    puppet: () => HanakoPuppet | null;
    /** 動かしている間だけ反応させる（止めているときに急に動かさない） */
    enabled: () => boolean;
    reaction: Reaction;
    /** target の高さのこの割合より下は、反応させない（下端をふわっと消しているときに使う） */
    bottom?: number;
    /** 頭の上でカーソルを行き来させると、なでられて喜ぶ */
    pettable?: boolean;
    /** 1回のクリックで出すハートの数 */
    hearts?: number;
};

/** target: クリックを受ける要素。ハートもこの中に出すので、position を static 以外にしておく */
export const addPuppetJoy = (target: HTMLElement, { puppet, enabled, reaction, bottom = 1, pettable = false, hearts = 1 }: Options) => {
    const isOnHanako = (e: MouseEvent) => {
        const p = puppet();
        if (!p || !enabled()) return false;
        const r = target.getBoundingClientRect();
        if (e.clientY > r.top + r.height * bottom) return false;
        return p.hitTest(e.clientX, e.clientY);
    };

    const popHeart = (e: MouseEvent, index = 0) => {
        const r = target.getBoundingClientRect();
        const heart = document.createElement('span');
        heart.className = 'puppet-heart';
        heart.style.left = `${((e.clientX - r.left) / r.width) * 100}%`;
        heart.style.top = `${((e.clientY - r.top) / r.height) * 100}%`;
        heart.style.setProperty('--tilt', `${Math.round(Math.random() * 30 - 15)}deg`);
        if (index > 0) {
            // 2つ目からは、小さめのハートを左右に散らして、少しずつ遅らせる
            heart.style.setProperty('--drift', `${(index % 2 ? 1 : -1) * Math.round(18 + Math.random() * 22)}px`);
            heart.style.setProperty('--size', String(0.55 + Math.random() * 0.3));
            heart.style.animationDelay = `${index * 70}ms`;
        }
        heart.innerHTML = HEART_SVG;
        heart.addEventListener('animationend', () => heart.remove());
        target.append(heart);
    };

    // なでている間のハートの間隔
    const PET_HEART_MS = 420;
    let lastHeart = 0;
    let last: { x: number; y: number } | null = null;
    const pet = (e: PointerEvent) => {
        const p = puppet()!;
        // 指でなぞるのはスクロールなので、なでたことにしない
        if (e.pointerType === 'touch' || !p.isHeadHeight(e.clientY)) {
            last = null;
            return;
        }
        const moved = last ? Math.hypot(e.clientX - last.x, e.clientY - last.y) / target.clientWidth : 0;
        last = { x: e.clientX, y: e.clientY };
        if (p.stroke(moved) && e.timeStamp - lastHeart > PET_HEART_MS) {
            lastHeart = e.timeStamp;
            popHeart(e, 1 + Math.floor(Math.random() * 2));
        }
    };

    target.addEventListener('pointermove', (e) => {
        const on = isOnHanako(e);
        target.classList.toggle('is-puppet-hover', on);
        if (pettable && on) pet(e);
        else last = null;
    });
    target.addEventListener('pointerleave', () => target.classList.remove('is-puppet-hover'));
    target.addEventListener('click', (e) => {
        if (!isOnHanako(e)) return;
        puppet()!.triggerReaction(reaction);
        for (let i = 0; i < hearts; i++) popHeart(e, i);
    });
};
