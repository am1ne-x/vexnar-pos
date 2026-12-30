/**
 * علامة بناء النسخة التجريبية.
 *
 * تُستبدل وقت البناء بقيمة ثابتة عبر define في electron.vite.config.ts
 * (VEXNAR_TRIAL_BUILD=1 للنسخة التجريبية). في الاختبارات والتطوير تكون false.
 * لا تُقرأ من أي ملف يستطيع المستخدم تعديله.
 */
declare const __VEXNAR_TRIAL_BUILD__: boolean | undefined

export const IS_TRIAL_BUILD: boolean =
  typeof __VEXNAR_TRIAL_BUILD__ !== 'undefined'
    ? __VEXNAR_TRIAL_BUILD__
    : typeof process !== 'undefined' && process.env?.VEXNAR_TRIAL_BUILD === '1'
