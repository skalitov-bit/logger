'use strict';
function page(prefix,r){
 const c=r.connection,valid=r.channels.filter(v=>v.status==='valid'&&v.id<52).length;
 const status=r.settings.replay?'Демонстрационный режим':c.connecting?'Проверка соединения':!c.running?'Нет подключения':c.mode==='passive'?'Только сигналы MGU':valid?'Есть показания DME':'Нет свежих показаний DME';
 return '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Logger · Диагностика</title>'+
 '<style>body{background:#121118;color:#faf8ff;font:17px/1.5 system-ui;margin:9vh auto;max-width:30em;padding:24px}b{color:#ff9929;letter-spacing:2px}h1{font-size:28px;line-height:1.2}p{color:#cbc6d0}a{display:block;color:#170e07;background:#ff9123;padding:16px;text-decoration:none;font-weight:bold;text-align:center}small{display:block;margin-top:24px;color:#aca7b1}</style>'+
 '<b>LOGGER &nbsp; / &nbsp; ДИАГНОСТИКА</b><h1>'+status+'</h1><p>Попыток подключения — '+c.attempts+'<br>Каналов DME со свежими данными — '+valid+'</p>'+
 '<a download href="'+prefix+'Logger-diagnostics.json">Скачать отчёт JSON</a><p>Отчёт содержит состояние на момент создания QR-кода, версии ПО блока, статистику каналов и события подключения.</p>'+
 '<small>Без VIN, значений датчиков и файлов поездки. Для обновления отчёта нажмите New QR в Logger. Оставьте экран открытым до завершения загрузки.</small></html>';
}
module.exports={page};
