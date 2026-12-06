/**
 * Studio Countdown Overlay (0s / 3s / 5s) before clean playback or recording.
 */

import { store } from '../state/store.js';

export class CountdownOverlay {
  constructor(el) {
    this.overlay = el.countdownOverlay;
    this.numEl = el.countdownNumber;
    this.captionEl = el.countdownCaption;
    this.cancelBtn = el.countdownCancelBtn;

    this.timerId = null;
    this.resolver = null;

    if (this.cancelBtn) {
      this.cancelBtn.addEventListener('click', () => this.cancel());
    }
  }

  /**
   * Run countdown for `seconds` seconds. Resolves `true` if completed, `false` if cancelled.
   */
  run(seconds, caption = 'Chuẩn bị phát sạch...') {
    this.cancel();
    if (!seconds || seconds <= 0 || !this.overlay) {
      return Promise.resolve(true);
    }

    return new Promise((resolve) => {
      this.resolver = resolve;
      let remaining = seconds;
      store.setState({ isCountingDown: true }, null);

      this.captionEl.textContent = caption;
      this.numEl.textContent = String(remaining);
      this.overlay.classList.remove('hidden');

      this.timerId = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          clearInterval(this.timerId);
          this.timerId = null;
          this.overlay.classList.add('hidden');
          store.setState({ isCountingDown: false }, null);
          const done = this.resolver;
          this.resolver = null;
          if (done) done(true);
        } else {
          this.numEl.textContent = String(remaining);
          // Trigger CSS pop animation restart
          this.numEl.classList.remove('pop');
          void this.numEl.offsetWidth;
          this.numEl.classList.add('pop');
        }
      }, 1000);
    });
  }

  cancel() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.overlay) {
      this.overlay.classList.add('hidden');
    }
    if (store.getState().isCountingDown) {
      store.setState({ isCountingDown: false }, null);
    }
    if (this.resolver) {
      const done = this.resolver;
      this.resolver = null;
      done(false);
    }
  }
}
