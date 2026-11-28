// Mono Editor — Live Interactive Playground (Phase 3)
// Try: Snippets (type "fn" or "forof"), Hover, Param Hints (greetAll(), F2 Rename, Ctrl+. Quick Fix)

const greetingBn = "বাংলাদেশ যুক্তাক্ষর ক্ষ ক্লান্ত";
const greetingHi = "नमस्ते प्रकृति संयुक्त अक्षर";
var legacyMode = true; // Place cursor here & press Ctrl+. (or click lightbulb) for Quick Fix!

/**
 * Greets a user in multiple scripts.
 * Indented lines inside block comments stay colored cleanly without leaking below.
 */
function greetAll(name, locale = "#fff") {
  const message = `Hello ${name} [${locale}]: ${greetingBn} | ${greetingHi}`;
  console.log();
  return message;
}



//#region Demo Runner
class MonoDemo {
  constructor() {
    this.title = title;
    this.summary = "Toggle Word Wrap, Dynamic Caret Color, Auto-Hide Scrollbars, or switch model tabs above (scroll & folds persist per file!).";
  }

  run(repeatCount = 3) {
    for (let i = 0; i < repeatCount; i++) {
      if (i % 2 === 0) {
        const result = greetAll(this.title, "bn");
        console.info(result);
      }
    }
  }
}
addEventListener()
document.addEventListener()
greetAll()
//#endregion
function apple(){
  gree
}
const demo = new MonoDemo("Mono");
demo.run(4);


greetAll()