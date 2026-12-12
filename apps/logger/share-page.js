'use strict';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function size(n){return n>=1048576?(n/1048576).toFixed(1)+' МБ':Math.max(1,Math.round(n/1024))+' КБ';}
function duration(ms){const s=Math.max(0,Math.round((Number(ms)||0)/1000));return Math.floor(s/60)+':'+('0'+s%60).slice(-2);}
function page(logs,prefix,o){
 const cards=logs.map((l,i)=>{
  const stamp=typeof l.startedUtc==='string'?l.startedUtc.slice(0,19).replace('T',' ')+' UTC':l.base;
  const csv=l.files.find(f=>f.suffix==='.csv');
  const link=(suffix,label,cls)=>'<a class="'+cls+'" download href="'+prefix+l.base+suffix+'">'+label+'</a>';
  return '<article><div class="eyebrow">'+(i===0?'ПОСЛЕДНЯЯ ЗАПИСЬ':'ЗАПИСЬ')+'</div><h2>'+esc(stamp)+'</h2><p>'+duration(l.durationMs)+' · '+esc(l.rows)+' строк · '+esc(l.channelCount||47)+' каналов · '+size(csv.size)+'</p>'+
   (!l.complete?'<p class="warning">Запись завершилась с ошибкой. Файл может быть неполным.</p>':'')+
   link('.csv','Скачать CSV','primary')+'<details><summary>Файлы для диагностики</summary>'+(l.files.some(f=>f.suffix==='.samples.csv')?link('.samples.csv','CSV новых измерений','secondary'):'')+link('.json','Метаданные и статистика JSON','secondary')+
   (l.files.some(f=>f.suffix==='.raw.jsonl')?link('.raw.jsonl','Исходные ответы DME','secondary'):'')+'</details></article>';
 }).join('');
 return '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Логи · Logger</title><style>'+ 
  '*{box-sizing:border-box}body{margin:0;background:#14111c;color:#faf8f6;font:16px/1.5 system-ui,sans-serif}main{max-width:680px;margin:auto;padding:28px 20px 48px}.eyebrow{font-size:12px;letter-spacing:.1em;color:#ff8a08;font-weight:700}h1{font-size:32px;margin:6px 0 8px}h2{font-size:19px;margin:8px 0;overflow-wrap:anywhere}p{color:#bcb5bf;margin:8px 0 20px}.tag{display:inline-block;background:#35251d;color:#ffbd76;border-radius:20px;padding:5px 12px;font-size:13px}article{margin-top:20px;padding:22px;border:1px solid #39323b;border-radius:3px;border-left:3px solid #ff8a08;background:#201e23}a{display:block;text-decoration:none;text-align:center;border-radius:0;padding:14px 12px;min-height:50px;font-weight:650}.primary{background:#ff8a08;color:#211308}.secondary{border:1px solid #765033;color:#ffc17b;margin-top:12px}summary{cursor:pointer;color:#bcb5bf;padding:16px 0 0;min-height:48px}.warning{color:#ffb777}.footer{font-size:13px;margin-top:28px}a:focus-visible,summary:focus-visible{outline:3px solid #ffb264;outline-offset:3px}</style><main><div class="eyebrow">LOGGER'+(o.demo?' · ДЕМОНСТРАЦИЯ':'')+'</div><h1>Ваши записи</h1><p>Выберите лог и сохраните CSV на телефон. Все доступные каналы включены в файл; пропуски оставлены пустыми.</p><span class="tag">'+(o.demo?'Демо-данные · этот компьютер':'Прямо из автомобиля · без интернета')+'</span>'+
  (o.active?'<p class="warning">Идёт новая запись. Нажмите Stop на MGU, затем обновите эту страницу.</p>':'')+
  (cards||'<article><h2>Пока нет сохранённых логов</h2><p>Начните запись в приложении и нажмите Stop.</p></article>')+
  '<p class="footer">Оставьте экран QR открытым до завершения скачивания. Ссылка действует 10 минут. Закрытие экрана завершает доступ. Файлы остаются в MGU.<br>Для отправки тюнеру откройте скачанный CSV в приложении «Файлы» и выберите «Поделиться».</p></main></html>';
}
module.exports={page,size,duration};
