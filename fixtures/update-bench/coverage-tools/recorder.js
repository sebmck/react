'use strict';

// The code that goes into a build, so that it says what ran. In Node it writes to files for
// each process. In browsers it sends that to coverage.js, which has a server for it. It never
// uses a timer, because many tests have their own clocks.
//
// Each point of a file is a byte in <file>-<process>.bin. What uses a feature is a line in
// <process>.tsv, with the side, the feature and the case: a test, a random app, or a page.

const createRecorder = ({name, side, folder, url, count}) => `
var $fs = (function () {
  var process = globalThis.process;
  return process && process.getBuiltinModule && process.getBuiltinModule("fs");
})();
var $canWrite = Boolean($fs && $fs.openSync), $folder = ${JSON.stringify(folder)};
var $send = (function () {
  var fetch = globalThis.fetch && globalThis.fetch.bind(globalThis), waiting = null;
  function send() {
    var body = waiting.join("\\n");
    waiting = null;
    fetch(${JSON.stringify(url)}, {method: "POST", mode: "no-cors", keepalive: body.length < 9000, body: body}).catch(function () {});
  }
  return function (line) {
    if (!fetch) return;
    if (waiting !== null) waiting.push(line);
    else {
      waiting = [line];
      Promise.resolve().then(send);
    }
  };
})();
var $ran = new Uint8Array(${count}), $file = null;
if ($canWrite) {
  var $path = $folder + "/${name}-" + globalThis.process.pid + ".bin";
  try {
    $file = $fs.openSync($path, "wx+");
    $fs.writeSync($file, $ran, 0, ${count}, 0);
  } catch (error) {
    // This process has loaded React before.
    $file = $fs.openSync($path, "r+");
    $fs.readSync($file, $ran, 0, ${count}, 0);
  }
}
function $c(point) {
  if ($ran[point] !== 0) return;
  $ran[point] = 1;
  if ($canWrite) $fs.writeSync($file, $ran, point, 1, point);
  else $send("point\\t${name}\\t" + point);
}
var $seen = {}, $page = "page " + Math.random().toString(36).slice(2);
function $getCase() {
  var jest = globalThis.expect && globalThis.expect.getState && globalThis.expect.getState();
  var vitest = globalThis.__vitest_worker__;
  // compare-apps.js and others set the first one.
  return globalThis.currentRandomApp ||
    (jest && jest.currentTestName ? jest.testPath + " " + jest.currentTestName :
    vitest && vitest.current ? vitest.filepath + " " + vitest.current.name : $page);
}
function $f(feature) {
  var line = "${side}\\t" + feature + "\\t" + $getCase().replace(/\\s+/g, " ").slice(-300);
  if ($seen[line]) return;
  $seen[line] = true;
  if ($canWrite) $fs.appendFileSync($folder + "/" + globalThis.process.pid + ".tsv", line + "\\n");
  else $send("feature\\t" + line);
}
`;

module.exports = {createRecorder};
