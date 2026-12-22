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
};

/** target: クリックを受ける要素。ハートもこの中に出すので、position を static 以外にしておく */
export const addPuppetJoy = (target: HTMLElement, { puppet, enabled, reaction, bottom = 1 }: Options) => {
    const isOnHanako = (e: MouseEvent) => {
        const p = puppet();
        if (!p || !enabled()) return false;
        const r = target.getBoundingClientRect();
        if (e.clientY > r.top + r.height * bottom) return false;
        return p.hitTest(e.clientX, e.clientY);
    };

    const popHeart = (e: MouseEvent) => {
        const r = target.getBoundingClientRect();
        const heart = document.createElement('span');
        heart.className = 'puppet-heart';
        heart.style.left = `${((e.clientX - r.left) / r.width) * 100}%`;
        heart.style.top = `${((e.clientY - r.top) / r.height) * 100}%`;
        heart.style.setProperty('--tilt', `${Math.round(Math.random() * 30 - 15)}deg`);
        heart.innerHTML = HEART_SVG;
        heart.addEventListener('animationend', () => heart.remove());
        target.append(heart);
    };

    target.addEventListener('pointermove', (e) => target.classList.toggle('is-puppet-hover', isOnHanako(e)));
    target.addEventListener('pointerleave', () => target.classList.remove('is-puppet-hover'));
    target.addEventListener('click', (e) => {
        if (!isOnHanako(e)) return;
        puppet()!.triggerReaction(reaction);
        popHeart(e);
    });
};
