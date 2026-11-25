(function () {
  var checked = [false, false, false];
  var items = document.querySelectorAll('.check-item');
  var scoreEl = document.getElementById('scoreLabel');
  var statusEl = document.getElementById('statusLine');
  var promoteBtn = document.getElementById('promoteBtn');

  function countChecked() {
    var total = 0;
    for (var i = 0; i < checked.length; i++) {
      if (checked[i]) total += 1;
    }
    return total;
  }

  function render(syncHost) {
    var count = countChecked();
    items.forEach(function (btn, idx) {
      var active = Boolean(checked[idx]);
      btn.classList.toggle('is-checked', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    if (scoreEl) scoreEl.textContent = count + ' / ' + checked.length;
    if (promoteBtn) promoteBtn.disabled = count < checked.length;
    if (statusEl) {
      statusEl.textContent =
        count === checked.length ? 'Ready to prioritize' : 'Check all items to prioritize';
    }

    if (syncHost && window.QuadsortBridge) {
      window.QuadsortBridge.reportState(count + '/' + checked.length + ' checked', {
        checkedCount: count,
        total: checked.length,
      });
    }
  }

  items.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var idx = Number(btn.getAttribute('data-index') || 0);
      checked[idx] = !checked[idx];
      if (window.QuadsortBridge) {
        window.QuadsortBridge.triggerHaptic('light');
      }
      render(true);
    });
  });

  if (promoteBtn) {
    promoteBtn.addEventListener('click', function () {
      if (window.QuadsortBridge) {
        window.QuadsortBridge.requestSort('up');
      }
    });
  }

  if (window.QuadsortBridge) {
    window.QuadsortBridge.onMessage(function (msg) {
      if (msg.type === 'host:init') {
        if (msg.payload && msg.payload.directionLabels && promoteBtn) {
          promoteBtn.textContent = msg.payload.directionLabels.up;
        }
        render(true);
      } else if (msg.type === 'host:ping') {
        if (statusEl) statusEl.textContent = 'Host ping acknowledged';
      } else if (msg.type === 'host:command' && msg.command === 'reset') {
        checked = [false, false, false];
        render(true);
        if (statusEl) statusEl.textContent = 'Reset by host';
      }
    });
  }

  render(true);
})();
