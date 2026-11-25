(function () {
  var totalSeconds = 120;
  var remainingSeconds = 120;
  var timerId = null;

  var clockEl = document.getElementById('clockDisplay');
  var fillEl = document.getElementById('progressFill');
  var toggleBtn = document.getElementById('toggleBtn');
  var keepBtn = document.getElementById('keepBtn');
  var noticeEl = document.getElementById('hostNotice');
  var presetButtons = document.querySelectorAll('.preset-btn');

  function formatTime(sec) {
    var mins = Math.floor(sec / 60);
    var rem = sec % 60;
    return String(mins).padStart(2, '0') + ':' + String(rem).padStart(2, '0');
  }

  function flashNotice(text) {
    if (!noticeEl) return;
    noticeEl.textContent = text;
    noticeEl.classList.add('is-highlight');
    window.setTimeout(function () {
      noticeEl.classList.remove('is-highlight');
    }, 900);
  }

  function syncBridgeState() {
    if (!window.QuadsortBridge) return;
    var status = timerId ? 'Running' : remainingSeconds === 0 ? 'Finished' : 'Ready';
    window.QuadsortBridge.reportState(status + ' · ' + formatTime(remainingSeconds), {
      remainingSeconds: remainingSeconds,
      running: Boolean(timerId),
    });
  }

  function render() {
    if (clockEl) clockEl.textContent = formatTime(remainingSeconds);
    if (fillEl) {
      var ratio = totalSeconds > 0 ? remainingSeconds / totalSeconds : 0;
      fillEl.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    }
    if (toggleBtn) {
      toggleBtn.textContent = timerId ? 'Pause' : remainingSeconds === 0 ? 'Restart' : 'Start';
    }
  }

  function stopTimer() {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
  }

  function resetTimer(seconds) {
    stopTimer();
    totalSeconds = seconds;
    remainingSeconds = seconds;
    render();
    syncBridgeState();
  }

  function toggleTimer() {
    if (timerId !== null) {
      stopTimer();
      render();
      syncBridgeState();
      return;
    }

    if (remainingSeconds === 0) {
      remainingSeconds = totalSeconds;
    }

    if (window.QuadsortBridge) {
      window.QuadsortBridge.triggerHaptic('light');
    }

    timerId = window.setInterval(function () {
      if (remainingSeconds > 0) {
        remainingSeconds -= 1;
        render();
        syncBridgeState();
      }
      if (remainingSeconds === 0) {
        stopTimer();
        render();
        syncBridgeState();
        flashNotice('Interval done');
        if (window.QuadsortBridge) {
          window.QuadsortBridge.triggerHaptic('medium');
        }
      }
    }, 1000);

    render();
    syncBridgeState();
  }

  presetButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var nextSeconds = Number(btn.getAttribute('data-seconds') || 120);
      presetButtons.forEach(function (item) {
        item.classList.toggle('is-active', item === btn);
      });
      resetTimer(nextSeconds);
    });
  });

  if (toggleBtn) {
    toggleBtn.addEventListener('click', toggleTimer);
  }

  if (keepBtn) {
    keepBtn.addEventListener('click', function () {
      if (window.QuadsortBridge) {
        window.QuadsortBridge.requestSort('right');
      }
    });
  }

  if (window.QuadsortBridge) {
    window.QuadsortBridge.onMessage(function (msg) {
      if (msg.type === 'host:init') {
        if (msg.payload && msg.payload.directionLabels && keepBtn) {
          keepBtn.textContent = msg.payload.directionLabels.right + ' card';
        }
        flashNotice('Connected');
        syncBridgeState();
      } else if (msg.type === 'host:ping') {
        flashNotice('Host ping received');
      } else if (msg.type === 'host:command' && msg.command === 'reset') {
        resetTimer(totalSeconds);
        flashNotice('Reset by host');
      } else if (msg.type === 'host:active' && !msg.active) {
        stopTimer();
        render();
      }
    });
  }

  render();
  syncBridgeState();
})();
