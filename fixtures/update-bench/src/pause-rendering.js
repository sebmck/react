// Stops a render in the middle, for as long as it takes to measure something.
//
// React continues a render that it paused when it gets a message from itself. This
// holds these messages back. Import it before React.
//
// React doesn't pause an update that's older than 5 seconds, and on a busy machine,
// rendering and measuring can take that long. So from the first pause on, the clock
// that React uses only moves when this says so.

let isPaused = false;
let heldMessages = [];
const postMessage = MessagePort.prototype.postMessage;
MessagePort.prototype.postMessage = function (...args) {
  if (isPaused) {
    heldMessages.push(() => postMessage.apply(this, args));
  } else {
    postMessage.apply(this, args);
  }
};

// Call this while a component renders. The render stops after it.
export function pauseRendering() {
  isPaused = true;
  // React only pauses if it has rendered for a while.
  const time = performance.now() + 50;
  performance.now = () => time;
}

export function continueRendering() {
  isPaused = false;
  const messages = heldMessages;
  heldMessages = [];
  messages.forEach(send => send());
}
