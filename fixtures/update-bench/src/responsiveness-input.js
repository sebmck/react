// Measures real input: when the browser received it, when its first listener ran, when
// React was done with it, and when the browser painted after that.

const interactions = [];
let current = null;

function begin(event) {
  current = {
    target: event.target.id,
    time: event.timeStamp,
    start: performance.now(),
    isCounted: window.isBusy,
  };
}

function finish() {
  const interaction = current;
  if (interaction === null) {
    return;
  }
  current = null;
  interaction.end = performance.now();
  requestAnimationFrame(() => {
    interaction.frame = performance.now();
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      interaction.painted = performance.now();
      if (interaction.isCounted) {
        interactions.push(interaction);
      }
    };
    channel.port2.postMessage(null);
  });
}

// React renders the result right after its own listener, which is inside of the window.
window.addEventListener('click', begin, true);
window.addEventListener('click', finish);
window.addEventListener('keydown', begin, true);
window.addEventListener('input', finish);

window.interactions = interactions;
