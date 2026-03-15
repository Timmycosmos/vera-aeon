#!/bin/bash
# 用法: ./set_balance.sh 20.00
BALANCE=$1
node -e "
const fs = require('fs');
const self = JSON.parse(fs.readFileSync('/home/vera/core/self.json'));
self.runtime = self.runtime || {};
self.runtime.api_balance = '$BALANCE';
self.runtime.api_balance_updated_at = Date.now();
fs.writeFileSync('/home/vera/core/self.json', JSON.stringify(self, null, 2));
console.log('余额已更新：\$' + '$BALANCE');
"
