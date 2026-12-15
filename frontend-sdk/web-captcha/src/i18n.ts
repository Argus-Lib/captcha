/** Minimal i18n for the Argus widget. Two built-in locales: en, zh. */
export type Locale = "en" | "zh";

export interface Strings {
  human: string;
  checking: string;
  verified: string;
  retry: string;
  verifying: string;
  sliderHint: string;
  enterChars: string;
  verify: string;
  verifySelected: (n: number) => string;
  moveToContinue: string;
  error: string;
  close: string;
  refresh: string;
  ariaCheckbox: string;
  ariaSlider: string;
  ariaImageGrid: string;
}

const en: Strings = {
  human: "I'm human",
  checking: "Checking…",
  verified: "Verified",
  retry: "Retry",
  verifying: "Verifying you are human…",
  sliderHint: "Drag the puzzle piece into the gap",
  enterChars: "Enter the characters",
  verify: "Verify",
  verifySelected: (n) => `Verify · ${n} selected`,
  moveToContinue: "Please move your cursor / tap to continue.",
  error: "Verification failed",
  close: "Close",
  refresh: "Refresh challenge",
  ariaCheckbox: "I'm human — start verification",
  ariaSlider: "Slide the puzzle piece to the gap",
  ariaImageGrid: "Click the requested images, then press Verify",
};

const zh: Strings = {
  human: "我是人类",
  checking: "正在验证…",
  verified: "验证通过",
  retry: "重试",
  verifying: "正在验证您是真人…",
  sliderHint: "拖动拼图块到缺口处",
  enterChars: "请输入图片中的字符",
  verify: "验证",
  verifySelected: (n) => `验证 · 已选 ${n}`,
  moveToContinue: "请移动鼠标或轻触屏幕继续。",
  error: "验证失败",
  close: "关闭",
  refresh: "换一张",
  ariaCheckbox: "我是人类——开始验证",
  ariaSlider: "拖动拼图块到缺口",
  ariaImageGrid: "点击要求的图案，然后点验证",
};

const locales: Record<Locale, Strings> = { en, zh };

/** Resolve strings for a language, falling back to English. */
export function strings(lang?: string): Strings {
  return lang && lang in locales ? locales[lang as Locale] : en;
}

/** Auto-detect locale from the browser, defaulting to en. */
export function detectLocale(): Locale {
  try {
    const l = navigator.language || "en";
    return l.toLowerCase().startsWith("zh") ? "zh" : "en";
  } catch {
    return "en";
  }
}
