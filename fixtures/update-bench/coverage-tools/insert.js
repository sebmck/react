'use strict';

// Puts code into a file without printing the rest of it again, so that its lines stay.
class CodeInserter {
  constructor(code) {
    this.code = code;
    this.inserts = [];
  }

  // What's opened first is around what's opened at the same place later.
  open(position, text) {
    this.inserts.push({
      position,
      closes: false,
      text,
      order: this.inserts.length,
    });
  }

  close(position, text) {
    this.inserts.push({
      position,
      closes: true,
      text,
      order: this.inserts.length,
    });
  }

  // With the parentheses around it.
  getRange({start, end, extra}) {
    if (!extra?.parenthesized) {
      return {start, end};
    }
    const rest = /^(\s|\/\*[^]*?\*\/|\/\/.*)*\)/.exec(this.code.slice(end));
    return {start: extra.parenStart, end: end + rest[0].length};
  }

  wrapExpression(node, before, after) {
    const {start, end} = this.getRange(node);
    this.open(start, before);
    this.close(end, after);
  }

  toString() {
    const sorted = [...this.inserts].sort(
      (a, b) =>
        a.position - b.position ||
        b.closes - a.closes ||
        (a.closes ? b.order - a.order : a.order - b.order)
    );
    let result = '';
    let position = 0;
    for (const insert of sorted) {
      result += this.code.slice(position, insert.position) + insert.text;
      position = insert.position;
    }
    return result + this.code.slice(position);
  }
}

module.exports = {CodeInserter};
