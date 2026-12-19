# 1. сначала — только схема, ничего не считает
node tools\bot-plans.js --schema

# 2. план для 20-60, где выбор ещё впереди
node tools\bot-plans.js --min 20 --max 60

# 3. весь мир
node tools\bot-plans.js

# 4. в таблицу
node tools\bot-plans.js --min 20 --max 60 --csv > plans.csv