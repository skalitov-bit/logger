'use strict';
const {profile:base}=require('./decoder');
const {definitions}=require('./extended-channels');
// Keep the verified ROM profile and its first 47 indices unchanged.
const profile=Object.assign({},base,{channels:base.channels.concat(definitions)});
module.exports={profile};
