import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
describe("real fold-safe pairing and QR dialogs",()=>{
 it("uses measured fold workspace rather than a hardcoded model breakpoint",()=>{
  const modal=readFileSync("src/components/multicam/ConnectModal.tsx","utf8");
  const css=readFileSync("src/styles.css","utf8");
  expect(modal).toContain("connect-fold-modal fixed inset-0");
  expect(css).toContain('[data-fold-workspace="pane"] .connect-fold-modal');
  expect(css).toContain("left: var(--fold-work-left, 0px)");
  expect(css).toContain("top: var(--fold-work-top, 0px)");
  expect(css).toContain("height: var(--fold-work-height, 100dvh)");
  expect(css).toContain("width: min(var(--fold-work-width, 100%), 100%)");
  expect(css).toContain("overflow-wrap: anywhere;");
 });
});


it("keeps pairing controls responsive and labelled in measured fold and tablet workspaces",()=>{
 const modal=readFileSync("src/components/multicam/ConnectModal.tsx","utf8");
 const css=readFileSync("src/styles.css","utf8");
 expect(modal).toContain('aria-pressed={host}');
 expect(modal).toContain('aria-pressed={!host}');
 expect(modal).toContain('aria-label={t("enterId")}');
 expect(modal).toContain('.slice(0,12)');
 expect(css).toContain('[data-fold-workspace="pane"] .connect-fold-modal .connect-role-switch button');
 expect(css).toContain(':root[data-tablet-layout="portrait"] .connect-fold-modal .connect-role-switch button');
 expect(css).toContain(':root[data-tablet-layout="landscape"] .connect-fold-modal .connect-role-switch button');
 expect(css).toContain('flex: 1 1 7rem;');
 expect(css).toContain('calc(var(--fold-work-height, var(--app-viewport-height, 100vh)) - 2rem)');
});


it("keeps Settings confirmation inside the same visible shell as export and pairing dialogs",()=>{
 const css=readFileSync("src/styles.css","utf8");
 const rule=css.slice(css.indexOf("/* Use actual visible space"));
 expect(rule).toContain(':root:not([data-fold-workspace="pane"]) .settings-confirm-overlay');
 expect(rule).toContain("top:var(--app-dialog-top,0px)");
 expect(rule).toContain("height:var(--app-dialog-height,100%)");
 expect(rule).toContain(".settings-confirm-card");
 expect(rule).toContain("overflow-y:auto");
});
