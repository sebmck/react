// Stops a render in the middle, for as long as it takes to measure something.
//
// React continues a render that it paused when it gets a message from itself. This
// holds these messages back. Import it before React.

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
  const end = performance.now() + 50;
  while (performance.now() < end) {}
}

export function continueRendering() {
  isPaused = false;
  const messages = heldMessages;
  heldMessages = [];
  messages.forEach(send => send());
}
