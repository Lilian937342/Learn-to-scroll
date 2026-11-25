(function () {
  var port = null;
  var connected = false;
  var initPayload = null;
  var pendingQueue = [];
  var listeners = [];

  function dispatchToListeners(message) {
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](message);
      } catch (err) {
        // Keep other listeners running if one throws.
      }
    }
  }

  function flushQueue() {
    if (!port) return;
    while (pendingQueue.length > 0) {
      port.postMessage(pendingQueue.shift());
    }
  }

  function attachPort(nextPort, payload) {
    if (port) {
      try {
        port.close();
      } catch (err) {
        // Ignore close errors.
      }
    }

    port = nextPort;
    connected = true;
    initPayload = payload || null;

    port.onmessage = function (event) {
      var data = event.data;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') {
        return;
      }

      if (data.type === 'host:ping') {
        send({
          type: 'app:pong',
          nonce: typeof data.nonce === 'string' ? data.nonce : '',
          timestamp: Date.now(),
        });
      }

      dispatchToListeners(data);
    };

    port.start();
    flushQueue();

    if (initPayload) {
      dispatchToListeners({
        type: 'host:init',
        payload: initPayload,
      });
    }
  }

  function send(message) {
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
      return;
    }

    if (port && connected) {
      port.postMessage(message);
    } else {
      pendingQueue.push(message);
    }
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'quadsort:connect' && event.ports && event.ports[0]) {
      attachPort(event.ports[0], data.payload || null);
    }
  });

  // Notify parent that this local webapp is ready to receive its dedicated MessagePort.
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: 'quadsort:ready' }, '*');
  }

  window.QuadsortBridge = {
    onMessage: function (handler) {
      if (typeof handler !== 'function') return function () {};
      listeners.push(handler);
      if (initPayload) {
        handler({ type: 'host:init', payload: initPayload });
      }
      return function () {
        var idx = listeners.indexOf(handler);
        if (idx !== -1) listeners.splice(idx, 1);
      };
    },
    reportState: function (summary, data) {
      send({
        type: 'app:state',
        summary: String(summary || '').slice(0, 80),
        data: data && typeof data === 'object' ? data : undefined,
      });
    },
    requestSort: function (direction) {
      send({
        type: 'card:request-sort',
        direction: direction,
      });
    },
    triggerHaptic: function (intensity) {
      send({
        type: 'app:haptic',
        intensity: intensity === 'medium' ? 'medium' : 'light',
      });
    },
  };
})();
