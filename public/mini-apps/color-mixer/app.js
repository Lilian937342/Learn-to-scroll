(function () {
  var hueInput = document.getElementById('hueInput');
  var satInput = document.getElementById('satInput');
  var lightInput = document.getElementById('lightInput');
  var swatchEl = document.getElementById('swatchPreview');
  var hexEl = document.getElementById('hexValue');
  var hostTagEl = document.getElementById('hostTag');
  var shuffleBtn = document.getElementById('shuffleBtn');
  var priorityBtn = document.getElementById('priorityBtn');

  function hslToHex(h, s, l) {
    var sNorm = s / 100;
    var lNorm = l / 100;
    var c = (1 - Math.abs(2 * lNorm - 1)) * sNorm;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var m = lNorm - c / 2;
    var r = 0;
    var g = 0;
    var b = 0;

    if (h < 60) {
      r = c; g = x; b = 0;
    } else if (h < 120) {
      r = x; g = c; b = 0;
    } else if (h < 180) {
      r = 0; g = c; b = x;
    } else if (h < 240) {
      r = 0; g = x; b = c;
    } else if (h < 300) {
      r = x; g = 0; b = c;
    } else {
      r = c; g = 0; b = x;
    }

    function toByte(v) {
      return Math.round((v + m) * 255)
        .toString(16)
        .padStart(2, '0')
        .toUpperCase();
    }

    return '#' + toByte(r) + toByte(g) + toByte(b);
  }

  function updateSwatch(notifyHost) {
    var h = Number(hueInput.value);
    var s = Number(satInput.value);
    var l = Number(lightInput.value);
    var hex = hslToHex(h, s, l);

    swatchEl.style.backgroundColor = hex;
    swatchEl.style.color = l > 62 ? '#141413' : '#FFFFFF';
    hexEl.textContent = hex;

    if (notifyHost && window.QuadsortBridge) {
      window.QuadsortBridge.reportState('Swatch ' + hex, {
        hex: hex,
        hsl: [h, s, l],
      });
    }
  }

  function randomize() {
    hueInput.value = String(Math.floor(Math.random() * 360));
    satInput.value = String(35 + Math.floor(Math.random() * 45));
    lightInput.value = String(30 + Math.floor(Math.random() * 35));
    updateSwatch(true);
    if (window.QuadsortBridge) {
      window.QuadsortBridge.triggerHaptic('light');
    }
  }

  [hueInput, satInput, lightInput].forEach(function (input) {
    input.addEventListener('input', function () {
      updateSwatch(true);
    });
  });

  shuffleBtn.addEventListener('click', randomize);

  priorityBtn.addEventListener('click', function () {
    updateSwatch(true);
    if (window.QuadsortBridge) {
      window.QuadsortBridge.requestSort('right');
    }
  });

  if (window.QuadsortBridge) {
    window.QuadsortBridge.onMessage(function (msg) {
      if (msg.type === 'host:init') {
        hostTagEl.textContent = 'Bridge active';
        updateSwatch(true);
      } else if (msg.type === 'host:ping') {
        hostTagEl.textContent = 'Host pinged';
      } else if (msg.type === 'host:command' && msg.command === 'reset') {
        hueInput.value = '211';
        satInput.value = '60';
        lightInput.value = '43';
        hostTagEl.textContent = 'Reset by host';
        updateSwatch(true);
      }
    });
  }

  updateSwatch(true);
})();
