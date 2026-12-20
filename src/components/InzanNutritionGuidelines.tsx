import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Client } from '../types';
import {
  DEFAULT_INZAN_NUTRITION_PROFILE,
  DEFAULT_MARKET_PICKS,
  INZAN_FOOD_GROUPS,
  INZAN_GOAL_MAP,
  INZAN_NUTRITION_PRINCIPLES,
  INZAN_TRAINING_FREQ_OPTIONS,
  InzanFoodGroupSpec,
  InzanNutritionGoal,
  InzanNutritionProfile,
  InzanServingIconKey,
  InzanTrainingFreq,
  InzanTrainingIntensity,
  InzanTrainingType,
  buildProfileOverridesFromClient,
  calculateInzanNutritionTargets,
  formatMarketListText,
} from '../utils/inzanNutritionCalculator';

interface InzanNutritionGuidelinesProps {
  client?: Client | null;
  clients?: Client[];
  latestMetrics?: { weight?: number; height?: number } | null;
  scopeKey?: string;
}

type SectionKey = 'plan' | 'principles' | 'servings' | 'foods' | 'market';
type FoodTabId = InzanFoodGroupSpec['id'];

interface StoredDayServings {
  date: string;
  n: Partial<Record<FoodTabId, number>>;
}

const MACRO_COLORS: Record<'c' | 'p' | 'f', string> = {
  c: 'var(--ng-gold)',
  p: 'var(--ng-bronze)',
  f: 'var(--ng-plum)',
};

const getTodayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

function readStorage<T>(storagePrefix: string, key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`${storagePrefix}-${key}`);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function writeStorage(storagePrefix: string, key: string, value: unknown): void {
  try {
    localStorage.setItem(`${storagePrefix}-${key}`, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode failures
  }
}

function ServingHandIcon({ icon }: { icon: InzanServingIconKey }) {
  switch (icon) {
    case 'open':
      return (
        <path d="M30 70V38a5 5 0 0110 0v22M40 56V28a5 5 0 0110 0v28M50 56V30a5 5 0 0110 0v26M60 58V40a5 5 0 0110 0v30c0 16-10 26-24 26-10 0-16-6-22-16L16 66a5 5 0 018-6l6 8" />
      );
    case 'fist':
      return (
        <>
          <path d="M28 44c0-6 5-10 10-10h26c8 0 12 5 12 12v18c0 16-10 26-26 26S24 80 24 66V54c0-5 4-8 8-8h14" />
          <path d="M40 34v12M52 34v12M64 34v12M46 46c6 0 8 4 8 8s-4 8-10 8" />
        </>
      );
    case 'palm':
      return (
        <>
          <path d="M26 52c0-14 10-22 24-22s24 8 24 22v14c0 16-10 26-24 26S26 82 26 66z" />
          <path d="M38 60c4 4 20 4 24 0" />
        </>
      );
    case 'spoon':
      return (
        <>
          <ellipse cx="50" cy="32" rx="14" ry="18" />
          <path d="M50 50v42" />
          <path d="M44 30c2-6 6-8 10-8" />
        </>
      );
  }
}

const SCOPED_STYLES = `
.inzan-ng-root{
  --ng-bg:#141414;
  --ng-panel:#1c1c1c;
  --ng-panel2:#242424;
  --ng-rule:#2e2e2e;
  --ng-ink:#ececec;
  --ng-soft:#a9a9a9;
  --ng-bronze:#a3a3a3;
  --ng-gold:#e6e6e6;
  --ng-sage:#cfcfcf;
  --ng-plum:#7c7c7c;
  container-type:inline-size;
  container-name:inzan-ng;
  width:100%;
  max-width:100%;
  color-scheme:dark;
  background:var(--ng-bg);
  color:var(--ng-ink);
  font:300 15px/1.55 Mulish,system-ui,sans-serif;
  border-top:1px solid var(--ng-rule);
  border-bottom:1px solid var(--ng-rule);
  border-left:0;
  border-right:0;
  overflow-x:clip;
}
.inzan-ng-root *,.inzan-ng-root *::before,.inzan-ng-root *::after{box-sizing:border-box;min-width:0}
.inzan-ng-root h1,.inzan-ng-root h2,.inzan-ng-root h3,.inzan-ng-root .ng-brand,.inzan-ng-root .ng-nav button,.inzan-ng-root .ng-tag,.inzan-ng-root .ng-btn,.inzan-ng-root .ng-num,.inzan-ng-root .ng-big{
  font-family:Michroma,Mulish,sans-serif;
  font-weight:400;
}
.inzan-ng-root h1{font-size:clamp(20px,6cqi,44px);line-height:1.18;letter-spacing:.07em;margin:.25em 0 .4em;text-wrap:balance;overflow-wrap:break-word;color:var(--ng-ink)}
.inzan-ng-root h2{font-size:clamp(17px,4.8cqi,28px);letter-spacing:.07em;line-height:1.22;margin:.3em 0 .5em;overflow-wrap:break-word;color:var(--ng-ink)}
.inzan-ng-root h3{font-size:11px;letter-spacing:.14em;margin:0 0 6px;color:var(--ng-ink)}
.inzan-ng-root p{margin:0 0 1em;max-width:68ch}
.inzan-ng-root b,.inzan-ng-root strong{font-weight:700}
.inzan-ng-root .ng-tag{font-size:10px;letter-spacing:.22em;color:var(--ng-soft);text-transform:uppercase}
.inzan-ng-root .ng-wrap{max-width:1240px;margin:0 auto}
.inzan-ng-root .ng-band{padding:24px 12px;border-top:1px solid var(--ng-rule)}
.inzan-ng-root .ng-lede{color:var(--ng-soft);font-size:14.5px;line-height:1.55}
.inzan-ng-root .ng-note{font-size:12.5px;color:var(--ng-soft)}
.inzan-ng-root .ng-header{border-bottom:1px solid var(--ng-rule);padding:0 12px}
.inzan-ng-root .ng-bar{max-width:1240px;margin:0 auto;display:flex;flex-direction:column;align-items:stretch;gap:4px;padding:12px 0 2px}
.inzan-ng-root .ng-brand{font-size:11px;letter-spacing:.24em;white-space:nowrap;color:var(--ng-ink)}
.inzan-ng-root .ng-brand span{border-left:1px solid var(--ng-ink);margin-left:8px;padding-left:8px;font-size:8.5px;letter-spacing:.28em}
.inzan-ng-root .ng-nav{display:flex;gap:14px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;margin:0 -12px;padding:0 12px}
.inzan-ng-root .ng-nav::-webkit-scrollbar{display:none}
.inzan-ng-root .ng-nav button{
  flex:0 0 auto;
  background:none;
  border:0;
  border-bottom:1px solid transparent;
  color:var(--ng-soft);
  font-size:9.5px;
  letter-spacing:.16em;
  padding:10px 0;
  white-space:nowrap;
  cursor:pointer;
}
.inzan-ng-root .ng-nav button:hover,.inzan-ng-root .ng-nav button:focus-visible{color:var(--ng-ink);border-color:var(--ng-ink);outline:none}
.inzan-ng-root .ng-panel{background:var(--ng-panel);border:1px solid var(--ng-rule);padding:14px;border-radius:0}
.inzan-ng-root .ng-calc{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.inzan-ng-root .ng-f{display:grid;gap:6px;margin-bottom:14px}
.inzan-ng-root .ng-f>label,.inzan-ng-root .ng-f>.ng-l{font-size:13px;color:var(--ng-soft)}
.inzan-ng-root .ng-two{display:grid;grid-template-columns:minmax(0,1fr);gap:0}
.inzan-ng-root .ng-three{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.inzan-ng-root .ng-three>.ng-f:last-child{grid-column:1 / -1}
.inzan-ng-root input[type=text],.inzan-ng-root input[type=number],.inzan-ng-root input[type=search],.inzan-ng-root select{
  font:400 16px Mulish,sans-serif;
  color:var(--ng-ink);
  background:var(--ng-panel2);
  border:1px solid var(--ng-rule);
  padding:10px 12px;
  min-height:44px;
  width:100%;
  max-width:100%;
  border-radius:0;
}
.inzan-ng-root select{
  appearance:none;
  background-image:linear-gradient(45deg,transparent 50%,var(--ng-gold) 50%),linear-gradient(135deg,var(--ng-gold) 50%,transparent 50%);
  background-position:calc(100% - 18px) 50%,calc(100% - 13px) 50%;
  background-size:5px 5px;
  background-repeat:no-repeat;
  padding-right:34px;
}
.inzan-ng-root .ng-unit{position:relative}
.inzan-ng-root .ng-unit input{padding:10px 34px 10px 10px}
.inzan-ng-root .ng-unit span{position:absolute;right:9px;top:50%;transform:translateY(-50%);font-size:12px;color:var(--ng-soft);pointer-events:none}
.inzan-ng-root input:focus-visible,.inzan-ng-root select:focus-visible,.inzan-ng-root button:focus-visible{outline:1px solid var(--ng-gold);outline-offset:2px}
.inzan-ng-root .ng-seg{display:flex;flex-wrap:wrap;border:1px solid var(--ng-rule)}
.inzan-ng-root .ng-seg button{flex:1 1 0;min-height:44px;background:none;border:0;color:var(--ng-soft);font:400 13px Mulish,sans-serif;cursor:pointer;padding:6px 4px;line-height:1.2;text-align:center;white-space:normal;border-radius:0}
.inzan-ng-root .ng-seg button+button{border-left:1px solid var(--ng-rule)}
.inzan-ng-root .ng-seg button[aria-pressed=true]{background:var(--ng-panel2);color:var(--ng-ink);box-shadow:inset 0 -2px 0 var(--ng-gold)}
.inzan-ng-root .ng-seg.wrap4{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.inzan-ng-root .ng-seg.wrap4 button{border:0;border-right:1px solid var(--ng-rule);border-bottom:1px solid var(--ng-rule)}
.inzan-ng-root .ng-seg.wrap4 button:nth-child(2n){border-right:0}
.inzan-ng-root .ng-seg.wrap4 button:nth-last-child(-n+2){border-bottom:0}
.inzan-ng-root .ng-res .ng-kc{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin:6px 0 2px}
.inzan-ng-root .ng-res .ng-kc .ng-big{font-size:clamp(32px,10cqi,52px);color:var(--ng-gold);line-height:1}
.inzan-ng-root .ng-ring{display:grid;gap:12px;align-items:center;margin-top:14px}
.inzan-ng-root .ng-ring svg{width:100%;max-width:150px;height:auto;display:block;margin:0 auto}
.inzan-ng-root .ng-macro{display:grid;grid-template-columns:8px minmax(0,1fr) auto;gap:2px 8px;align-items:baseline;padding:8px 0;border-bottom:1px solid var(--ng-rule)}
.inzan-ng-root .ng-macro:last-child{border:0}
.inzan-ng-root .ng-dot{width:8px;height:8px;border-radius:50%;display:inline-block}
.inzan-ng-root .ng-macro .ng-g{font-family:Michroma,sans-serif;font-size:clamp(14px,4cqi,18px);white-space:nowrap;text-align:right;color:var(--ng-ink)}
.inzan-ng-root .ng-macro small{grid-column:2/4;color:var(--ng-soft);font-size:12px}
.inzan-ng-root .ng-macro b{font-weight:600;white-space:normal;font-size:13.5px;line-height:1.25}
.inzan-ng-root .ng-mini{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:14px}
.inzan-ng-root .ng-mini div{border:1px solid var(--ng-rule);padding:10px}
.inzan-ng-root .ng-mini .ng-big{font-size:clamp(15px,4.6cqi,22px);color:var(--ng-ink);white-space:nowrap;display:block}
.inzan-ng-root .ng-how{margin-top:14px;font-size:13px;color:var(--ng-soft);border-top:1px solid var(--ng-rule);padding-top:12px}
.inzan-ng-root .ng-how summary{cursor:pointer;color:var(--ng-ink);min-height:32px}
.inzan-ng-root .ng-how ol{padding-left:16px;margin:8px 0 0;font-size:12.5px;overflow-wrap:break-word}
.inzan-ng-root .ng-grid2{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-items:start}
.inzan-ng-root .ng-card{background:var(--ng-panel);border:1px solid var(--ng-rule);border-radius:0}
.inzan-ng-root .ng-card>button{
  all:unset;
  box-sizing:border-box;
  display:grid;
  grid-template-columns:auto minmax(0,1fr) 20px;
  gap:4px 10px;
  width:100%;
  padding:12px;
  cursor:pointer;
}
.inzan-ng-root .ng-card>button:focus-visible{outline:1px solid var(--ng-gold);outline-offset:-1px}
.inzan-ng-root .ng-num{font-size:18px;color:#5c5c5c;line-height:1;grid-row:1/3}
.inzan-ng-root .ng-card h3{margin:0;align-self:end;font-size:10.5px;letter-spacing:.1em;line-height:1.35;overflow-wrap:break-word}
.inzan-ng-root .ng-card .ng-sum{grid-column:2;color:var(--ng-soft);font-size:13.5px;line-height:1.4}
.inzan-ng-root .ng-plus{grid-row:1/3;grid-column:3;align-self:center;width:16px;height:16px;position:relative}
.inzan-ng-root .ng-plus::before,.inzan-ng-root .ng-plus::after{content:"";position:absolute;left:0;top:7px;width:16px;height:1px;background:var(--ng-gold);transition:transform .25s}
.inzan-ng-root .ng-plus::after{transform:rotate(90deg)}
.inzan-ng-root .ng-card[data-open="true"] .ng-plus::after{transform:rotate(0)}
.inzan-ng-root .ng-more{display:none;padding:0 12px 14px;font-size:14px}
.inzan-ng-root .ng-card[data-open="true"] .ng-more{display:block}
.inzan-ng-root .ng-more p:last-child{margin:0}
.inzan-ng-root .ng-ratio{display:flex;height:32px;margin:8px 0 4px;border:1px solid var(--ng-rule)}
.inzan-ng-root .ng-ratio div{display:grid;place-items:center;font-size:12px;color:#141414;font-weight:700}
.inzan-ng-root .ng-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 8px;align-items:center;padding:10px 0;border-bottom:1px solid var(--ng-rule)}
.inzan-ng-root .ng-row:last-child{border:0}
.inzan-ng-root .ng-row h3{font-size:11px;letter-spacing:.12em}
.inzan-ng-root .ng-row .ng-t{font-size:12px;color:var(--ng-soft);display:block}
.inzan-ng-root .ng-tokens{display:flex;gap:6px;flex-wrap:wrap;grid-column:1/3}
.inzan-ng-root .ng-tok{width:40px;height:40px;border:1px solid var(--ng-rule);background:none;cursor:pointer;display:grid;place-items:center;padding:0;border-radius:0}
.inzan-ng-root .ng-tok svg{width:24px;height:24px;stroke:#555;fill:none;stroke-width:6}
.inzan-ng-root .ng-tok.min{border-color:#444}
.inzan-ng-root .ng-tok[aria-pressed=true]{background:var(--ng-panel2);border-color:var(--c)}
.inzan-ng-root .ng-tok[aria-pressed=true] svg{stroke:var(--c)}
.inzan-ng-root .ng-state{font-size:12px;white-space:nowrap;color:var(--ng-soft);text-align:right;grid-row:1;grid-column:2}
.inzan-ng-root .ng-state.ok{color:var(--ng-sage)}
.inzan-ng-root .ng-btn{background:none;border:1px solid var(--ng-ink);color:var(--ng-ink);font-size:9.5px;letter-spacing:.14em;padding:0 12px;min-height:42px;cursor:pointer;border-radius:0;display:inline-flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap}
.inzan-ng-root .ng-btn:hover{background:var(--ng-ink);color:var(--ng-bg)}
.inzan-ng-root .ng-tabs{display:flex;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;border-bottom:1px solid var(--ng-rule);margin:0 -12px 14px;padding:0 12px}
.inzan-ng-root .ng-tabs::-webkit-scrollbar{display:none}
.inzan-ng-root .ng-tabs button{flex:none;background:none;border:0;border-bottom:2px solid transparent;color:var(--ng-soft);font:400 9.5px Michroma,sans-serif;letter-spacing:.12em;padding:12px 10px;min-height:44px;white-space:nowrap;cursor:pointer;border-radius:0}
.inzan-ng-root .ng-tabs button[aria-selected=true]{color:var(--ng-ink);border-color:var(--c)}
.inzan-ng-root .ng-group{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.inzan-ng-root .ng-hand{display:grid;grid-template-columns:56px minmax(0,1fr);gap:12px;padding:12px;align-items:center}
.inzan-ng-root .ng-hand svg{width:56px;height:56px;stroke:var(--c);fill:none;stroke-width:2.4}
.inzan-ng-root .ng-hand .ng-big{font-size:22px;color:var(--c);line-height:1.1}
.inzan-ng-root .ng-foods{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:12px}
.inzan-ng-root .ng-food{display:flex;align-items:center;gap:8px;background:var(--ng-panel);border:1px solid var(--ng-rule);padding:8px 10px;min-height:44px;cursor:pointer;font:300 13.5px/1.25 Mulish,sans-serif;color:var(--ng-ink);text-align:left;overflow-wrap:break-word;border-radius:0}
.inzan-ng-root .ng-food::before{content:"";width:14px;height:14px;border:1px solid #555;flex:none}
.inzan-ng-root .ng-food[aria-pressed=true]{border-color:var(--c)}
.inzan-ng-root .ng-food[aria-pressed=true]::before{background:var(--c);border-color:var(--c)}
.inzan-ng-root .ng-list{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
.inzan-ng-root .ng-list h3{color:var(--c);border-bottom:1px solid var(--ng-rule);padding-bottom:8px;margin-bottom:4px}
.inzan-ng-root .ng-list label{display:flex;gap:10px;align-items:center;min-height:38px;font-size:14px;cursor:pointer;color:var(--ng-ink)}
.inzan-ng-root .ng-list input[type=checkbox]{accent-color:var(--ng-gold);width:20px;height:20px;min-height:0;flex:none}
.inzan-ng-root .ng-acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
.inzan-ng-root .ng-footer{border-top:1px solid var(--ng-rule);padding:18px 12px;font-size:11.5px;color:var(--ng-soft)}
.inzan-ng-root .ng-footer .ng-wrap{display:grid;gap:6px}
.inzan-ng-root .ng-client-pick{padding-bottom:12px;margin-bottom:14px;border-bottom:1px solid var(--ng-rule)}
@container inzan-ng (max-width: 339px){
  .inzan-ng-root .ng-foods{grid-template-columns:minmax(0,1fr)}
}
@container inzan-ng (min-width: 420px){
  .inzan-ng-root .ng-three{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
  .inzan-ng-root .ng-three>.ng-f:last-child{grid-column:auto}
  .inzan-ng-root .ng-tok{width:44px;height:44px}
  .inzan-ng-root .ng-tok svg{width:28px;height:28px}
}
@container inzan-ng (min-width: 620px){
  .inzan-ng-root{border:1px solid var(--ng-rule);font-size:16px;line-height:1.6}
  .inzan-ng-root h1{letter-spacing:.12em}
  .inzan-ng-root h2{letter-spacing:.12em}
  .inzan-ng-root h3{font-size:12px;letter-spacing:.18em}
  .inzan-ng-root .ng-tag{letter-spacing:.3em}
  .inzan-ng-root .ng-lede{font-size:16px}
  .inzan-ng-root .ng-note{font-size:13px}
  .inzan-ng-root .ng-band{padding:44px max(3vw,24px)}
  .inzan-ng-root .ng-header{padding:0 max(3vw,24px)}
  .inzan-ng-root .ng-footer{padding:22px max(3vw,24px);font-size:12px}
  .inzan-ng-root .ng-panel{padding:18px}
  .inzan-ng-root .ng-bar{flex-direction:row;align-items:center;gap:20px;padding:0;min-height:60px}
  .inzan-ng-root .ng-brand{font-size:12px;letter-spacing:.42em}
  .inzan-ng-root .ng-brand span{margin-left:10px;padding-left:12px;font-size:9px;letter-spacing:.5em}
  .inzan-ng-root .ng-nav{margin:0 0 0 auto;padding:0;gap:18px;flex-shrink:1;min-width:0}
  .inzan-ng-root .ng-nav button{font-size:10px;letter-spacing:.22em;padding:12px 0}
  .inzan-ng-root .ng-grid2{grid-template-columns:repeat(2,minmax(0,1fr))}
  .inzan-ng-root .ng-two{grid-template-columns:repeat(2,minmax(0,1fr));gap:0 12px}
  .inzan-ng-root .ng-ring{grid-template-columns:140px minmax(0,1fr);gap:18px}
  .inzan-ng-root .ng-ring svg{max-width:170px}
  .inzan-ng-root .ng-dot{width:10px;height:10px}
  .inzan-ng-root .ng-macro{grid-template-columns:10px minmax(0,1fr) auto;gap:2px 10px}
  .inzan-ng-root .ng-macro b{font-size:14px}
  .inzan-ng-root .ng-mini{gap:10px}
  .inzan-ng-root .ng-mini div{padding:12px}
  .inzan-ng-root .ng-card>button{padding:16px;gap:4px 14px}
  .inzan-ng-root .ng-num{font-size:22px}
  .inzan-ng-root .ng-card h3{font-size:12px;letter-spacing:.18em}
  .inzan-ng-root .ng-card .ng-sum{font-size:14.5px}
  .inzan-ng-root .ng-more{padding:0 16px 18px;font-size:15px}
  .inzan-ng-root .ng-row{grid-template-columns:minmax(150px,190px) minmax(0,1fr) auto;gap:8px 12px;padding:12px 0}
  .inzan-ng-root .ng-row h3{font-size:12px;letter-spacing:.18em}
  .inzan-ng-root .ng-row .ng-t{font-size:13px}
  .inzan-ng-root .ng-tokens{grid-column:auto}
  .inzan-ng-root .ng-state{grid-row:auto;grid-column:auto;font-size:13px}
  .inzan-ng-root .ng-btn{font-size:10px;letter-spacing:.22em;padding:0 16px;min-height:44px}
  .inzan-ng-root .ng-tabs{margin:0 0 22px;padding:0}
  .inzan-ng-root .ng-tabs button{font-size:10.5px;letter-spacing:.18em;padding:14px 12px;min-height:46px}
  .inzan-ng-root .ng-foods{grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin-top:14px}
  .inzan-ng-root .ng-food{padding:0 12px;min-height:46px;font-size:15px;gap:10px}
  .inzan-ng-root .ng-list{grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}
  .inzan-ng-root .ng-list label{min-height:40px;font-size:15px;gap:12px}
  .inzan-ng-root .ng-seg.wrap4{display:flex}
  .inzan-ng-root .ng-seg.wrap4 button{border:0}
  .inzan-ng-root .ng-seg.wrap4 button+button{border-left:1px solid var(--ng-rule)}
}
@container inzan-ng (min-width: 880px){
  .inzan-ng-root .ng-calc{grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:18px;align-items:start}
  .inzan-ng-root .ng-res{position:sticky;top:16px}
  .inzan-ng-root .ng-list{grid-template-columns:repeat(3,minmax(0,1fr))}
  .inzan-ng-root .ng-group{grid-template-columns:240px minmax(0,1fr);gap:32px}
  .inzan-ng-root .ng-hand{grid-template-columns:minmax(0,1fr);text-align:center;padding:24px}
  .inzan-ng-root .ng-hand svg{width:110px;height:110px;margin:0 auto}
  .inzan-ng-root .ng-hand .ng-big{font-size:28px}
  .inzan-ng-root .ng-footer .ng-wrap{display:flex;justify-content:space-between;gap:12px}
}
@media(prefers-reduced-motion:reduce){.inzan-ng-root *{transition:none!important}}
`;

export default function InzanNutritionGuidelines({
  client,
  clients,
  latestMetrics,
  scopeKey = 'default',
}: InzanNutritionGuidelinesProps) {
  const storagePrefix = `inzan-ng-${scopeKey}`;

  const sectionRefs = {
    plan: useRef<HTMLElement | null>(null),
    principles: useRef<HTMLElement | null>(null),
    servings: useRef<HTMLElement | null>(null),
    foods: useRef<HTMLElement | null>(null),
    market: useRef<HTMLElement | null>(null),
  };

  const clientOverrides = useMemo(
    () => buildProfileOverridesFromClient(client, latestMetrics),
    [client, latestMetrics]
  );

  const [profile, setProfile] = useState<InzanNutritionProfile>(() => {
    const stored = readStorage<Partial<InzanNutritionProfile>>(storagePrefix, 'prof', {});
    const legacyClient = readStorage<string>(storagePrefix, 'client', '');
    return {
      ...DEFAULT_INZAN_NUTRITION_PROFILE,
      ...clientOverrides,
      ...stored,
      client: stored.client || legacyClient || clientOverrides.client || '',
    };
  });

  // Apply fresh client overrides when member data finishes loading and profile lacks saved edits
  useEffect(() => {
    const stored = readStorage<Partial<InzanNutritionProfile> | null>(storagePrefix, 'prof', null);
    if (!stored) {
      setProfile((prev) => ({
        ...prev,
        ...clientOverrides,
      }));
    } else if (!stored.client && clientOverrides.client) {
      setProfile((prev) => (prev.client ? prev : { ...prev, client: clientOverrides.client || '' }));
    }
  }, [storagePrefix, clientOverrides]);

  const updateProfile = (patch: Partial<InzanNutritionProfile>) => {
    setProfile((prev) => {
      const next = { ...prev, ...patch };
      writeStorage(storagePrefix, 'prof', next);
      return next;
    });
  };

  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [clientFilterQuery, setClientFilterQuery] = useState<string>('');

  const filteredClients = useMemo(() => {
    if (!clients || clients.length === 0) return [];
    const q = clientFilterQuery.trim().toLowerCase();
    const sorted = [...clients].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    if (!q) return sorted.slice(0, 150);
    return sorted
      .filter(
        (c) =>
          (c.name || '').toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q) ||
          (c.memberId || '').toLowerCase().includes(q)
      )
      .slice(0, 100);
  }, [clients, clientFilterQuery]);

  const handleLoadMemberIntoProfile = (cid: string) => {
    setSelectedClientId(cid);
    const chosen = clients?.find((c) => c.id === cid);
    if (!chosen) return;
    const overrides = buildProfileOverridesFromClient(chosen, null);
    updateProfile(overrides);
    toast.success(`Loaded ${chosen.name} into calculator`);
  };

  const [openPrinciples, setOpenPrinciples] = useState<Set<number>>(
    () => new Set(readStorage<number[]>(storagePrefix, 'open', []))
  );

  const togglePrinciple = (idx: number) => {
    setOpenPrinciples((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      writeStorage(storagePrefix, 'open', [...next]);
      return next;
    });
  };

  const [dayServings, setDayServings] = useState<StoredDayServings>(() => {
    const today = getTodayKey();
    const stored = readStorage<StoredDayServings>(storagePrefix, 'day', { date: today, n: {} });
    return stored.date === today ? stored : { date: today, n: {} };
  });

  const handleToggleServing = (groupId: FoodTabId, tokenNum: number) => {
    const today = getTodayKey();
    setDayServings((prev) => {
      const base = prev.date === today ? prev : { date: today, n: {} };
      const current = base.n[groupId] || 0;
      const nextVal = current === tokenNum ? tokenNum - 1 : tokenNum;
      const next: StoredDayServings = {
        date: today,
        n: { ...base.n, [groupId]: nextVal },
      };
      writeStorage(storagePrefix, 'day', next);
      return next;
    });
  };

  const handleResetDay = () => {
    const next: StoredDayServings = { date: getTodayKey(), n: {} };
    setDayServings(next);
    writeStorage(storagePrefix, 'day', next);
  };

  const [activeFoodTab, setActiveFoodTab] = useState<FoodTabId>(() => {
    const stored = readStorage<string>(storagePrefix, 'tab', 'veg');
    return INZAN_FOOD_GROUPS.some((g) => g.id === stored) ? (stored as FoodTabId) : 'veg';
  });

  const handleSelectFoodTab = (tabId: FoodTabId) => {
    setActiveFoodTab(tabId);
    writeStorage(storagePrefix, 'tab', tabId);
  };

  const [marketPicks, setMarketPicks] = useState<Set<string>>(
    () => new Set(readStorage<string[]>(storagePrefix, 'pick', DEFAULT_MARKET_PICKS))
  );
  const [copyMessage, setCopyMessage] = useState<string>('');

  const toggleFoodPick = (food: string) => {
    setMarketPicks((prev) => {
      const next = new Set(prev);
      if (next.has(food)) next.delete(food);
      else next.add(food);
      writeStorage(storagePrefix, 'pick', [...next]);
      return next;
    });
    setCopyMessage('');
  };

  const clearMarketPicks = () => {
    const next = new Set<string>();
    setMarketPicks(next);
    writeStorage(storagePrefix, 'pick', []);
    setCopyMessage('');
  };

  const handleCopyMarketList = async () => {
    const txt = formatMarketListText(marketPicks, profile.client);
    try {
      await navigator.clipboard.writeText(txt);
      setCopyMessage('Copied.');
      toast.success('Market list copied to clipboard');
    } catch {
      setCopyMessage('Copy was blocked. Select the list and copy it manually.');
    }
  };

  const result = useMemo(() => calculateInzanNutritionTargets(profile), [profile]);

  const handleShareWhatsApp = () => {
    const listText = formatMarketListText(marketPicks, profile.client);
    const targetsLine = result.valid
      ? `INZAN Daily Targets${profile.client ? ` (${profile.client})` : ''}: ${Math.round(result.kcal)} kcal | Protein ${result.protein}g | Carbs ${result.carb}g | Fat ${result.fat}g | Water ${result.waterLiters}L\n\n`
      : '';
    const url = `https://wa.me/?text=${encodeURIComponent(targetsLine + listText)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const scrollToSection = (key: SectionKey) => {
    sectionRefs[key].current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const activeGroup: InzanFoodGroupSpec = useMemo(
    () => INZAN_FOOD_GROUPS.find((g) => g.id === activeFoodTab) ?? INZAN_FOOD_GROUPS[0]!,
    [activeFoodTab]
  );

  // Donut SVG geometry (exact r=78, strokeWidth=24)
  const radius = 78;
  const circumference = 2 * Math.PI * radius;
  const donutSegments = useMemo(() => {
    if (!result.valid) return [];
    const totalKcal = result.macros.reduce((sum, m) => sum + m.kcal, 0) || 1;
    let offset = 0;
    return result.macros.map((macro) => {
      const segLen = (circumference * macro.kcal) / totalKcal;
      const item = {
        key: macro.key,
        color: MACRO_COLORS[macro.key],
        dashArray: `${Math.max(0, segLen - 2)} ${Math.max(0, circumference - segLen + 2)}`,
        dashOffset: -offset,
      };
      offset += segLen;
      return item;
    });
  }, [result, circumference]);

  const carbPercent = result.macros[0]?.percent ?? 0;

  return (
    <div className="inzan-ng-root">
      <style>{SCOPED_STYLES}</style>

      <header className="ng-header">
        <div className="ng-bar">
          <div className="ng-brand">
            INZAN<span>ATHLETICS</span>
          </div>
          <nav className="ng-nav" aria-label="Nutrition guide sections">
            <button type="button" onClick={() => scrollToSection('plan')}>
              YOUR PLAN
            </button>
            <button type="button" onClick={() => scrollToSection('principles')}>
              PRINCIPLES
            </button>
            <button type="button" onClick={() => scrollToSection('servings')}>
              SERVINGS
            </button>
            <button type="button" onClick={() => scrollToSection('foods')}>
              FOOD GUIDE
            </button>
            <button type="button" onClick={() => scrollToSection('market')}>
              MARKET LIST
            </button>
          </nav>
        </div>
      </header>

      <main>
        {/* SECTION 1: YOUR PLAN */}
        <section ref={sectionRefs.plan} className="ng-band" style={{ borderTop: 0 }}>
          <div className="ng-wrap">
            <div className="ng-tag">[ Nutrition guidelines ]</div>
            <h1>NATURAL &amp; WHOLE FOOD</h1>
            <p className="ng-lede">
              Most of your diet should be natural, organic produce (non-starchy vegetables and fresh fruit) and lean
              animal protein. Vary the colour and family of your produce, and eliminate processed foods, additives and
              preservatives. Fill in your profile to get your daily targets.
            </p>

            <div className="ng-calc">
              <form className="ng-panel" onSubmit={(e) => e.preventDefault()} autoComplete="off">
                <div className="ng-tag" style={{ marginBottom: 14 }}>
                  [ Client profile ]
                </div>

                {clients && clients.length > 0 && (
                  <div className="ng-client-pick">
                    <div className="ng-f" style={{ marginBottom: 8 }}>
                      <label htmlFor="ng-client-search">Quick-load CRM member (optional)</label>
                      <div className="ng-two">
                        <input
                          id="ng-client-search"
                          type="search"
                          placeholder="Filter member by name, phone or ID..."
                          value={clientFilterQuery}
                          onChange={(e) => setClientFilterQuery(e.target.value)}
                          style={{ marginBottom: 8 }}
                        />
                        <select
                          aria-label="Select CRM member"
                          value={selectedClientId}
                          onChange={(e) => handleLoadMemberIntoProfile(e.target.value)}
                          style={{ marginBottom: 8 }}
                        >
                          <option value="">Choose member ({filteredClients.length})...</option>
                          {filteredClients.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                              {c.memberId ? ` (${c.memberId})` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                <div className="ng-f">
                  <label htmlFor="ng-client">Client name</label>
                  <input
                    id="ng-client"
                    type="text"
                    placeholder="Full name"
                    value={profile.client}
                    onChange={(e) => updateProfile({ client: e.target.value })}
                  />
                </div>

                <div className="ng-f">
                  <span className="ng-l" id="ng-l-sex">
                    Gender
                  </span>
                  <div className="ng-seg" role="group" aria-labelledby="ng-l-sex">
                    <button
                      type="button"
                      aria-pressed={profile.sex === 'm'}
                      onClick={() => updateProfile({ sex: 'm' })}
                    >
                      Male
                    </button>
                    <button
                      type="button"
                      aria-pressed={profile.sex === 'f'}
                      onClick={() => updateProfile({ sex: 'f' })}
                    >
                      Female
                    </button>
                  </div>
                </div>

                <div className="ng-three">
                  <div className="ng-f">
                    <label htmlFor="ng-age">Age</label>
                    <div className="ng-unit">
                      <input
                        id="ng-age"
                        type="number"
                        inputMode="numeric"
                        min={14}
                        max={90}
                        value={profile.age}
                        onChange={(e) => updateProfile({ age: e.target.value })}
                      />
                      <span>yrs</span>
                    </div>
                  </div>
                  <div className="ng-f">
                    <label htmlFor="ng-ht">Height</label>
                    <div className="ng-unit">
                      <input
                        id="ng-ht"
                        type="number"
                        inputMode="numeric"
                        min={120}
                        max={230}
                        value={profile.ht}
                        onChange={(e) => updateProfile({ ht: e.target.value })}
                      />
                      <span>cm</span>
                    </div>
                  </div>
                  <div className="ng-f">
                    <label htmlFor="ng-wt">Weight</label>
                    <div className="ng-unit">
                      <input
                        id="ng-wt"
                        type="number"
                        inputMode="decimal"
                        min={35}
                        max={250}
                        step={0.5}
                        value={profile.wt}
                        onChange={(e) => updateProfile({ wt: e.target.value })}
                      />
                      <span>kg</span>
                    </div>
                  </div>
                </div>

                <div className="ng-two">
                  <div className="ng-f">
                    <label htmlFor="ng-freq">Training frequency</label>
                    <select
                      id="ng-freq"
                      value={profile.freq}
                      onChange={(e) => updateProfile({ freq: e.target.value as InzanTrainingFreq })}
                    >
                      {INZAN_TRAINING_FREQ_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="ng-f">
                    <label htmlFor="ng-type">Training type</label>
                    <select
                      id="ng-type"
                      value={profile.type}
                      onChange={(e) => updateProfile({ type: e.target.value as InzanTrainingType })}
                    >
                      <option value="res">Resistance</option>
                      <option value="end">Endurance</option>
                      <option value="mix">Mixed / sport</option>
                    </select>
                  </div>
                </div>

                <div className="ng-f">
                  <span className="ng-l" id="ng-l-int">
                    Training intensity
                  </span>
                  <div className="ng-seg" role="group" aria-labelledby="ng-l-int">
                    {(
                      [
                        ['low', 'Low'],
                        ['mod', 'Moderate'],
                        ['high', 'High'],
                      ] as [InzanTrainingIntensity, string][]
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        aria-pressed={profile.int === val}
                        onClick={() => updateProfile({ int: val })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="ng-f" style={{ marginBottom: 0 }}>
                  <span className="ng-l" id="ng-l-goal">
                    Goal
                  </span>
                  <div className="ng-seg wrap4" role="group" aria-labelledby="ng-l-goal">
                    {(['loss', 'keep', 'gain', 'perf'] as InzanNutritionGoal[]).map((goalKey) => (
                      <button
                        key={goalKey}
                        type="button"
                        aria-pressed={profile.goal === goalKey}
                        onClick={() => updateProfile({ goal: goalKey })}
                      >
                        {INZAN_GOAL_MAP[goalKey].shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              </form>

              <div className="ng-panel ng-res" aria-live="polite">
                <div className="ng-tag">[ Your daily targets ]</div>
                <div className="ng-kc">
                  <span className="ng-big">
                    {result.valid ? Math.round(result.kcal).toLocaleString('en-US') : '—'}
                  </span>
                  <span className="ng-note">kcal a day</span>
                </div>
                <div className="ng-note">{result.kcalNote}</div>

                <div className="ng-ring">
                  <svg
                    viewBox="0 0 200 200"
                    role="img"
                    aria-label={
                      result.valid
                        ? result.macros.map((m) => `${m.name} ${m.percent}%`).join(', ')
                        : 'Macro distribution'
                    }
                  >
                    {result.valid && (
                      <>
                        <circle cx="100" cy="100" r={radius} fill="none" stroke="#262626" strokeWidth="24" />
                        {donutSegments.map((seg) => (
                          <circle
                            key={seg.key}
                            cx="100"
                            cy="100"
                            r={radius}
                            fill="none"
                            stroke={seg.color}
                            strokeWidth="24"
                            strokeDasharray={seg.dashArray}
                            strokeDashoffset={seg.dashOffset}
                            transform="rotate(-90 100 100)"
                          />
                        ))}
                        <text
                          x="100"
                          y="98"
                          textAnchor="middle"
                          fill="#ececec"
                          fontFamily="Michroma, sans-serif"
                          fontSize="26"
                        >
                          {carbPercent}%
                        </text>
                        <text
                          x="100"
                          y="124"
                          textAnchor="middle"
                          fill="#a9a9a9"
                          fontFamily="Mulish, sans-serif"
                          fontSize="14"
                          letterSpacing="2"
                        >
                          CARBS
                        </text>
                      </>
                    )}
                  </svg>

                  <div>
                    {result.macros.map((m) => (
                      <div key={m.key} className="ng-macro">
                        <span className="ng-dot" style={{ background: MACRO_COLORS[m.key] }} />
                        <b>
                          {m.name} · {m.percent}%
                        </b>
                        <span className="ng-g">{m.grams} g</span>
                        <small>{m.description}</small>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="ng-mini">
                  <div>
                    <span className="ng-note">Water</span>
                    <span className="ng-big">{result.valid ? `${result.waterLiters} L` : '—'}</span>
                    <span className="ng-note">3–4 L guide</span>
                  </div>
                  <div>
                    <span className="ng-note">Pre-workout snack</span>
                    <span className="ng-big">{result.preWorkoutRatio}</span>
                    <span className="ng-note">protein : carb</span>
                  </div>
                </div>

                <details className="ng-how">
                  <summary>How this is calculated</summary>
                  {result.steps.length > 0 && (
                    <ol>
                      {result.steps.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ol>
                  )}
                </details>
              </div>
            </div>

            <p className="ng-note" style={{ marginTop: 12 }}>
              These are starting estimates. Your coach will adjust them as your body composition and training change.
            </p>
          </div>
        </section>

        {/* SECTION 2: EIGHT PRINCIPLES */}
        <section ref={sectionRefs.principles} className="ng-band">
          <div className="ng-wrap">
            <div className="ng-tag">[ How to eat ]</div>
            <h2>EIGHT PRINCIPLES</h2>
            <p className="ng-lede">Tap any principle for the full guideline.</p>

            <div className="ng-grid2">
              {INZAN_NUTRITION_PRINCIPLES.map((principle, idx) => {
                const isOpen = openPrinciples.has(idx);
                return (
                  <article
                    key={principle.number}
                    className="ng-card"
                    data-open={isOpen ? 'true' : undefined}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={`ng-principle-${idx}`}
                      onClick={() => togglePrinciple(idx)}
                    >
                      <span className="ng-num">{principle.number}</span>
                      <h3>{principle.title}</h3>
                      <span className="ng-sum">{principle.summary}</span>
                      <span className="ng-plus" aria-hidden="true" />
                    </button>
                    <div className="ng-more" id={`ng-principle-${idx}`}>
                      {principle.paragraphs.map((parts, pIdx) => (
                        <p key={pIdx}>
                          {parts.map((part, partIdx) =>
                            part.bold ? (
                              <b key={partIdx}>{part.text}</b>
                            ) : (
                              <React.Fragment key={partIdx}>{part.text}</React.Fragment>
                            )
                          )}
                        </p>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 3: HAND-SIZED SERVINGS */}
        <section ref={sectionRefs.servings} className="ng-band">
          <div className="ng-wrap">
            <div className="ng-tag">[ Today ]</div>
            <h2>HAND-SIZED SERVINGS</h2>

            <div className="ng-panel">
              <div className="ng-acts" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
                <span className="ng-note" style={{ maxWidth: '40ch' }}>
                  Tap a token for each serving you eat. Outlined tokens are the minimum.
                </span>
                <button type="button" className="ng-btn" onClick={handleResetDay}>
                  RESET DAY
                </button>
              </div>

              <div>
                {INZAN_FOOD_GROUPS.map((group) => {
                  const count = dayServings.n[group.id] || 0;
                  const metMin = count >= group.min;
                  return (
                    <div
                      key={group.id}
                      className="ng-row"
                      style={{ ['--c' as string]: group.color } as React.CSSProperties}
                    >
                      <div>
                        <h3 style={{ margin: 0 }}>{group.name}</h3>
                        <span className="ng-t">
                          {group.min}–{group.max} a day · {group.servingCue}
                        </span>
                      </div>

                      <div className="ng-tokens">
                        {Array.from({ length: group.max }, (_, k) => {
                          const tokenVal = k + 1;
                          const pressed = k < count;
                          return (
                            <button
                              key={tokenVal}
                              type="button"
                              className={`ng-tok${k < group.min ? ' min' : ''}`}
                              aria-pressed={pressed}
                              aria-label={`${group.name.toLowerCase()} serving ${tokenVal}`}
                              onClick={() => handleToggleServing(group.id, tokenVal)}
                            >
                              <svg viewBox="0 0 100 100" aria-hidden="true">
                                <ServingHandIcon icon={group.icon} />
                              </svg>
                            </button>
                          );
                        })}
                      </div>

                      <span className={`ng-state${metMin ? ' ok' : ''}`}>
                        {count} of {group.min}–{group.max}
                        {metMin ? ' ✓' : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="ng-panel" style={{ marginTop: 10 }}>
              <h3>AROUND YOUR WORKOUT</h3>
              <p className="ng-note" style={{ margin: '4px 0 6px' }}>
                High glycemic load fruit and vegetables belong around your workouts. Showing{' '}
                {result.trainingTypeLabel.toLowerCase()} training from your profile.
              </p>
              {result.workoutRatios.map((ratioVal) => (
                <div key={ratioVal}>
                  <div className="ng-note" style={{ marginTop: 12, color: 'var(--ng-ink)' }}>
                    {ratioVal === 2 ? 'Resistance' : 'Endurance'} · pre-workout snack
                  </div>
                  <div className="ng-ratio" role="img" aria-label={`Protein to carb 1 to ${ratioVal}`}>
                    <div style={{ flex: 1, background: 'var(--ng-bronze)' }}>P 1</div>
                    <div style={{ flex: ratioVal, background: 'var(--ng-gold)' }}>CARB {ratioVal}</div>
                  </div>
                  <p className="ng-note" style={{ margin: 0 }}>
                    {ratioVal === 2
                      ? 'Post-workout: glucose and protein, to replenish glycogen stores and the free amino acid pool.'
                      : 'Post-workout: water, glucose, electrolytes and protein.'}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 4: FOOD GUIDE */}
        <section ref={sectionRefs.foods} className="ng-band">
          <div className="ng-wrap">
            <div className="ng-tag">[ Nutrient breakdown ]</div>
            <h2>FOOD GUIDE</h2>
            <p className="ng-lede">
              Your hand is the measuring tool. Tap foods to add them to your market list.
            </p>

            <div className="ng-tabs" role="tablist" aria-label="Food groups">
              {INZAN_FOOD_GROUPS.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  role="tab"
                  aria-selected={group.id === activeGroup.id}
                  style={{ ['--c' as string]: group.color } as React.CSSProperties}
                  onClick={() => handleSelectFoodTab(group.id)}
                >
                  {group.name}
                </button>
              ))}
            </div>

            <div
              className="ng-group"
              role="tabpanel"
              style={{ ['--c' as string]: activeGroup.color } as React.CSSProperties}
            >
              <div className="ng-panel ng-hand">
                <svg viewBox="0 0 100 100" aria-hidden="true">
                  <ServingHandIcon icon={activeGroup.icon} />
                </svg>
                <div>
                  <div className="ng-big">
                    {activeGroup.min}–{activeGroup.max}
                  </div>
                  <div className="ng-note">
                    servings a day
                    <br />
                    one serving is {activeGroup.servingCue}
                  </div>
                </div>
              </div>

              <div>
                <h3 style={{ color: 'var(--c)' }}>{activeGroup.name}</h3>
                <p>{activeGroup.description}</p>
                <div className="ng-foods">
                  {activeGroup.foods.map((food) => {
                    const isPicked = marketPicks.has(food);
                    return (
                      <button
                        key={food}
                        type="button"
                        className="ng-food"
                        aria-pressed={isPicked}
                        onClick={() => toggleFoodPick(food)}
                      >
                        {food}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 5: MARKET LIST */}
        <section ref={sectionRefs.market} className="ng-band">
          <div className="ng-wrap">
            <div className="ng-tag">[ Market list ]</div>
            <h2>SHOPPING LIST</h2>

            <div className="ng-acts">
              <button type="button" className="ng-btn" onClick={handleCopyMarketList}>
                COPY LIST
              </button>
              <button type="button" className="ng-btn" onClick={handleShareWhatsApp}>
                SHARE WHATSAPP
              </button>
              <button type="button" className="ng-btn" onClick={clearMarketPicks}>
                CLEAR
              </button>
              <span className="ng-note" role="status">
                {copyMessage}
              </span>
            </div>

            <div className="ng-list">
              {INZAN_FOOD_GROUPS.map((group) => (
                <section
                  key={group.id}
                  style={{ ['--c' as string]: group.color } as React.CSSProperties}
                >
                  <h3>{group.name}</h3>
                  {group.foods.map((food) => (
                    <label key={`${group.id}-${food}`}>
                      <input
                        type="checkbox"
                        checked={marketPicks.has(food)}
                        onChange={() => toggleFoodPick(food)}
                      />
                      <span>{food}</span>
                    </label>
                  ))}
                </section>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="ng-footer">
        <div className="ng-wrap">
          <span>INZAN TRAINING SYSTEMS · Nutrition guidelines</span>
          <span>Targets vary with sex, age, body mass, body composition and training.</span>
        </div>
      </footer>
    </div>
  );
}
