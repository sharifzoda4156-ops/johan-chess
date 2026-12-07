import globals from 'globals';

// Catches typos and dead code: undefined names, unused variables/imports.
export default [
 {files:['public/engine-worker.js'],languageOptions:{globals:{importScripts:'readonly'}}},
 {ignores:['dist/**','node_modules/**','public/engine/**','public/chess.js','android/**','training/**']},
 {
  files:['public/**/*.js'],
  languageOptions:{ecmaVersion:2023,sourceType:'module',globals:{...globals.browser,Capacitor:'readonly',Buffer:'readonly'}},
  rules:{'no-undef':'error','no-unused-vars':['error',{args:'none',caughtErrors:'none'}],'no-dupe-keys':'error','no-unreachable':'error','no-redeclare':'error'}
 },
 {
  files:['lib/**/*.js','lib/**/*.mjs','scripts/**/*.mjs','test/**/*.mjs','server.mjs'],
  languageOptions:{ecmaVersion:2023,sourceType:'module',globals:{...globals.node,...globals.browser}},
  rules:{'no-undef':'error','no-unused-vars':['error',{args:'none',caughtErrors:'none'}],'no-unreachable':'error'}
 }
];
