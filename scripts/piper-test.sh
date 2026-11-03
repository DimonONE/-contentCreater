set -e
apt-get update -qq >/dev/null 2>&1
apt-get install -y -qq curl >/dev/null 2>&1
cd /tmp
echo "=== download piper ==="
curl -fsSL -o piper.tar.gz https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz
echo "piper dl: $(stat -c%s piper.tar.gz) bytes"
tar xzf piper.tar.gz
echo "extracted; binary: $(ls piper/piper)"
echo "=== download ru voice ==="
mkdir -p voices
curl -fsSL -o voices/ru.onnx "https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium.onnx"
echo "onnx: $(stat -c%s voices/ru.onnx) bytes"
curl -fsSL -o voices/ru.onnx.json "https://huggingface.co/rhasspy/piper-voices/resolve/main/ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium.onnx.json"
echo "json: $(stat -c%s voices/ru.onnx.json) bytes"
echo "=== synth ==="
echo "Привет, это проверка синтеза речи Пайпер." | ./piper/piper --model voices/ru.onnx --output_file /tmp/out.wav 2>/tmp/err.log && echo "SYNTH OK: $(stat -c%s /tmp/out.wav) bytes" || { echo "SYNTH FAIL"; tail -8 /tmp/err.log; }
