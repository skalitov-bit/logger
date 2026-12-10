'use strict';
const fs = require('fs'); const path = require('path'); const cp = require('child_process');
const root = path.join(__dirname, 'dist', 'sergei_45e_logger', 'source');
let files = 0;
function walk(dir) {
    fs.readdirSync(dir).forEach(n => {
        const f = path.join(dir,n);
        if (fs.statSync(f).isDirectory()) return walk(f);
        if (!f.endsWith('.js')) return;
        cp.execFileSync(process.execPath,['--check',f]); files++;
        const src = fs.readFileSync(f,'utf8'); let m;
        const re = /require\(['"](\.\.?\/[^'"]+)['"]\)/g;
        while ((m=re.exec(src))) {
            // JSDoc includes usage snippets; check only real executable require statements.
            const start = src.lastIndexOf('\n', m.index) + 1;
            if (src.slice(start,m.index).trim().startsWith('*')) continue;
            const dest=path.resolve(path.dirname(f),m[1]);
            if (![dest,dest+'.js',dest+'.json',path.join(dest,'index.js')].some(x => fs.existsSync(x))) throw new Error('Missing local dependency: '+f+' -> '+m[1]);
        }
    });
}
walk(root);
const pkg = JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
if (pkg.mguHmi.join(',') !== 'ID7') throw new Error('Wrong platform');
if (fs.existsSync(path.join(root,'node_modules','oap-sdk'))) throw new Error('SDK must not be distributed');
console.log('PASS: '+files+' packaged JS files parse; local dependencies resolve; ID7 metadata; SDK excluded');
