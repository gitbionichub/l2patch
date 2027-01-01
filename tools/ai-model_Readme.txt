cd G:\Games\La2SoloServer

# посмотреть, что доступно
node ai-model.js --list

# выбрать интерактивно (номер из списка)
node ai-model.js

# без вопросов
node ai-model.js --model qwen/qwen3.5-9b

# сменить и адрес, и модель
node ai-model.js --url http://127.0.0.1:1235/v1/chat/completions --model google/gemma-4-12b

# пропустить проверку (если модель грузится долго)
node ai-model.js --model qwen/qwen3.5-9b --no-test