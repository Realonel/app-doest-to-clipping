"""Caption-language helpers: local English→Hindi translation and Hinglish transliteration.

The translation checkpoint (Paar en→hi, int8 CTranslate2) is small and runs on CPU.
It is downloaded once on first use; English captions and Hindi-source videos never need it.
"""
from __future__ import annotations

import os
import re
import urllib.request
from pathlib import Path

MODEL_REPO = "udgamlabs/Paar-en-hi"
MODEL_DIR_NAME = "paar-en-hi"
MODEL_BASE_URL = f"https://huggingface.co/{MODEL_REPO}/resolve/main/"
MODEL_FILES = (
    "config.json",
    "tokenizer.json",
    "ct2-int8/config.json",
    "ct2-int8/shared_vocabulary.json",
    "ct2-int8/model.bin",
)

_TRANSLATORS: dict[str, tuple[object, object]] = {}

DEVANAGARI_CONSONANTS = {
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "ळ": "l", "व": "v",
    "श": "sh", "ष": "sh", "स": "s", "ह": "h",
}
NUKTA_CONSONANTS = {"क": "q", "ख": "kh", "ग": "g", "ज": "z", "ड": "r", "ढ": "rh", "फ": "f", "य": "y"}
DEVANAGARI_VOWELS = {
    "अ": "a", "आ": "aa", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u", "ऋ": "ri",
    "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o",
}
VOWEL_SIGNS = {
    "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri",
    "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o",
}
DEVANAGARI_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
NUKTA = "\u093c"
VIRAMA = "\u094d"
ANUSVARA = "\u0902"
CANDRABINDU = "\u0901"
VISARGA = "\u0903"
DEVANAGARI_RANGE = re.compile(r"[\u0900-\u097F]")

# High-frequency words where plain character transliteration reads awkwardly.
HINGLISH_WORDS = {
    "मैं": "main", "मुझे": "mujhe", "मेरा": "mera", "मेरी": "meri", "मेरे": "mere",
    "हम": "hum", "हमें": "hamein", "हमारा": "hamara", "हमारी": "hamari", "हमारे": "hamare",
    "तुम": "tum", "तुम्हें": "tumhein", "तुम्हारा": "tumhara", "आप": "aap", "आपको": "aapko",
    "आपका": "aapka", "आपकी": "aapki", "आपके": "aapke", "वह": "woh", "वो": "wo",
    "उसने": "usne", "उसे": "use", "उसका": "uska", "उसकी": "uski", "उसके": "uske",
    "यह": "yeh", "ये": "ye", "इसे": "ise", "इसका": "iska", "इसकी": "iski", "इसके": "iske",
    "जो": "jo", "जिसने": "jisne", "जिसे": "jise", "जिसका": "jiska", "क्या": "kya", "कौन": "kaun",
    "कैसे": "kaise", "क्यों": "kyun", "कहाँ": "kahan", "कब": "kab", "कितना": "kitna", "कितने": "kitne",
    "कितनी": "kitni", "कुछ": "kuch", "सब": "sab", "सभी": "sabhi", "कोई": "koi", "हर": "har",
    "एक": "ek", "दो": "do", "तीन": "teen", "चार": "char", "पाँच": "paanch", "पांच": "paanch",
    "दस": "das", "सौ": "sau", "हज़ार": "hazar", "हजार": "hazar", "लाख": "lakh", "करोड़": "crore",
    "है": "hai", "हैं": "hain", "था": "tha", "थी": "thi", "थे": "the", "हो": "ho",
    "हूँ": "hoon", "हूं": "hoon", "होगा": "hoga", "होगी": "hogi", "होंगे": "honge",
    "कर": "kar", "करना": "karna", "करने": "karne", "करता": "karta", "करती": "karti", "करते": "karte",
    "करें": "karen", "करो": "karo", "किया": "kiya", "की": "ki", "के": "ke", "का": "ka",
    "को": "ko", "से": "se", "में": "mein", "पर": "par", "और": "aur", "या": "ya",
    "भी": "bhi", "नहीं": "nahi", "न": "na", "तो": "to", "ही": "hi", "तक": "tak",
    "लिए": "liye", "साथ": "saath", "बिना": "bina", "बाद": "baad", "पहले": "pehle", "अब": "ab",
    "फिर": "phir", "जब": "jab", "तब": "tab", "यहाँ": "yahan", "वहाँ": "wahan", "ऐसा": "aisa",
    "वैसा": "waisa", "इसलिए": "isliye", "लेकिन": "lekin", "मगर": "magar", "क्योंकि": "kyunki",
    "अगर": "agar", "रहा": "raha", "रही": "rahi", "रहे": "rahe", "गया": "gaya", "गई": "gayi",
    "गए": "gaye", "दिया": "diya", "दी": "di", "दिए": "diye", "लिया": "liya", "ली": "li",
    "बना": "bana", "बनाना": "banana", "बनाने": "banane", "बनाता": "banata", "बनाते": "banate",
    "बनाई": "banai", "बनाया": "banaya", "सकता": "sakta", "सकते": "sakte", "सकती": "sakti",
    "चाहिए": "chahiye", "चाहता": "chahta", "चाहते": "chahte", "रखना": "rakhna", "रखते": "rakhte",
    "देता": "deta", "देते": "dete", "देती": "deti", "मिलता": "milta", "मिलती": "milti", "मिलते": "milte",
    "आता": "aata", "आती": "aati", "आते": "aate", "जाता": "jata", "जाती": "jati", "जाते": "jate",
    "लगता": "lagta", "लगती": "lagti", "लगते": "lagte", "दिखता": "dikhta", "दिखती": "dikhti",
    "समझ": "samajh", "समझना": "samajhna", "सीखना": "seekhna", "बोलना": "bolna", "कहना": "kehna",
    "कहते": "kehte", "कहता": "kehta", "सुनना": "sunna", "देखना": "dekhna", "देखो": "dekho",
    "देखिए": "dekhiye", "चलिए": "chaliye", "शुरू": "shuru", "खत्म": "khatam", "ज़रूरी": "zaroori",
    "जरूरी": "zaroori", "आसान": "aasan", "मुश्किल": "mushkil", "सही": "sahi", "गलत": "galat",
    "अच्छा": "accha", "अच्छी": "acchi", "अच्छे": "acche", "बहुत": "bahut", "ज़्यादा": "zyada",
    "ज्यादा": "zyada", "थोड़ा": "thoda", "थोड़ी": "thodi", "थोड़े": "thode", "सबसे": "sabse",
    "आज": "aaj", "कल": "kal", "अभी": "abhi", "हमेशा": "hamesha", "कभी": "kabhi", "रोज़": "roz",
    "रोज": "roz", "दिन": "din", "रात": "raat", "सुबह": "subah", "शाम": "shaam", "समय": "samay",
    "साल": "saal", "सप्ताह": "saptah", "हफ्ते": "hafte", "हफ्ता": "hafta", "महीने": "mahine",
    "महीना": "mahina", "दिनों": "dinon", "लोग": "log", "लोगों": "logon", "बात": "baat",
    "बातें": "baatein", "काम": "kaam", "चीज़": "cheez", "चीज": "cheez", "वीडियो": "video",
    "वीडियोज़": "videos", "तरीका": "tarika", "तरीके": "tarike", "तेज़": "tez", "तेज": "tez",
    "आसानी": "aasani", "मदद": "madad", "जानकारी": "jaankari", "सवाल": "sawal", "जवाब": "jawab",
    "कंटेंट": "content", "कैमरा": "camera", "फोन": "phone", "ऑनलाइन": "online", "यूट्यूब": "YouTube",
    "इंटरनेट": "internet", "मतलब": "matlab", "बिल्कुल": "bilkul", "शायद": "shayad", "जैसे": "jaise",
    "वैसे": "waise", "पता": "pata", "चलो": "chalo", "आओ": "aao", "बताओ": "batao", "बताता": "batata",
    "बताना": "batana", "सुनो": "suno", "सोचो": "socho", "समझो": "samjho", "होता": "hota",
    "होती": "hoti", "होते": "hote", "रहना": "rahna", "रहते": "rahte", "रहती": "rahti",
}
_TOKEN_RE = re.compile(r"^([^\w\u0900-\u097F]*)(.*?)([^\w\u0900-\u097F]*)$", re.UNICODE)
_EDGE_PUNCT = "।“”‘’…"


def has_devanagari(text: str) -> bool:
    return bool(DEVANAGARI_RANGE.search(text))


def _is_devanagari_letter(ch: str) -> bool:
    code = ord(ch)
    return 0x0900 <= code <= 0x097F and ch not in (VIRAMA, NUKTA, ANUSVARA, CANDRABINDU, VISARGA) and ch not in VOWEL_SIGNS


def _transliterate_word(word: str) -> str:
    chars = list(word)
    out: list[str] = []
    i = 0
    n = len(chars)
    while i < n:
        ch = chars[i]
        if ch in DEVANAGARI_CONSONANTS:
            base = DEVANAGARI_CONSONANTS[ch]
            i += 1
            if i < n and chars[i] == NUKTA:
                base = NUKTA_CONSONANTS.get(ch, base)
                i += 1
            out.append(base)
            if i < n and chars[i] in VOWEL_SIGNS:
                out.append(VOWEL_SIGNS[chars[i]])
                i += 1
            elif i < n and chars[i] == VIRAMA:
                i += 1
            elif i < n and _is_devanagari_letter(chars[i]):
                out.append("a")
            # A word-final consonant drops its inherent "a" (राम -> ram, not rama).
        elif ch in DEVANAGARI_VOWELS:
            out.append(DEVANAGARI_VOWELS[ch])
            i += 1
        elif ch in VOWEL_SIGNS:
            out.append(VOWEL_SIGNS[ch])
            i += 1
        elif ch in (ANUSVARA, CANDRABINDU):
            out.append("n")
            i += 1
        elif ch == VISARGA:
            out.append("h")
            i += 1
        elif ch == NUKTA:
            i += 1
        elif ch == "।":
            out.append(".")
            i += 1
        elif "\u0966" <= ch <= "\u096f":
            out.append(ch.translate(DEVANAGARI_DIGITS))
            i += 1
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def to_hinglish(text: str) -> str:
    """Romanise Devanagari into everyday Hinglish, leaving English words untouched."""
    if not text:
        return ""
    parts = re.split(r"(\s+)", text)
    converted: list[str] = []
    for part in parts:
        if not part or part.isspace():
            converted.append(part)
            continue
        match = _TOKEN_RE.match(part)
        if not match:
            converted.append(part.replace("।", "."))
            continue
        pre, core, post = match.groups()
        post = post.replace("।", ".")
        if not core:
            converted.append(pre + post)
        elif core in HINGLISH_WORDS:
            converted.append(pre + HINGLISH_WORDS[core] + post)
        elif has_devanagari(core):
            converted.append(pre + _transliterate_word(core) + post)
        else:
            converted.append(pre + core + post)
    result = "".join(converted).replace("।", ".")
    result = re.sub(r"\s+([,.!?;:])", r"\1", result)
    return re.sub(r"\s+", " ", result).strip()


def _model_dir(models_dir: str | None) -> Path:
    base = Path(models_dir) if models_dir else Path(__file__).resolve().parent.parent / ".data" / "models"
    return base / MODEL_DIR_NAME


def _ensure_model(models_dir: str | None, emit=None) -> Path:
    root = _model_dir(models_dir)
    missing = [name for name in MODEL_FILES if not (root / name).is_file() or (root / name).stat().st_size == 0]
    if not missing:
        return root
    if emit:
        emit({"type": "status", "message": "Fetching the compact Hindi caption model (one-time, 18 MB)…"})
    for name in missing:
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(target.suffix + ".part")
        request = urllib.request.Request(MODEL_BASE_URL + name, headers={"User-Agent": "snipwave/0.1"})
        with urllib.request.urlopen(request, timeout=45) as response, open(tmp, "wb") as handle:
            while True:
                chunk = response.read(1 << 16)
                if not chunk:
                    break
                handle.write(chunk)
        os.replace(tmp, target)
    return root


def _load_translator(models_dir: str | None, emit=None):
    key = str(_model_dir(models_dir))
    if key in _TRANSLATORS:
        return _TRANSLATORS[key]
    root = _ensure_model(models_dir, emit)
    try:
        import ctranslate2
        from tokenizers import Tokenizer
    except Exception as exc:  # pragma: no cover - environment problem
        raise RuntimeError(f"Hindi caption translation needs ctranslate2 and tokenizers: {exc}") from exc
    tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
    translator = ctranslate2.Translator(
        str(root / "ct2-int8"),
        device="cpu",
        compute_type="int8",
        intra_threads=max(1, min(4, os.cpu_count() or 2)),
    )
    _TRANSLATORS[key] = (tokenizer, translator)
    return tokenizer, translator


def translate_to_hindi(texts: list[str], models_dir: str | None = None, emit=None) -> list[str]:
    """Translate English strings to Hindi, keeping one output per input string."""
    cleaned = [re.sub(r"\s+", " ", (text or "")).strip() for text in texts]
    results = [""] * len(cleaned)
    indexes = [i for i, text in enumerate(cleaned) if text]
    if not indexes:
        return results
    tokenizer, translator = _load_translator(models_dir, emit)
    batch_size = 16
    for offset in range(0, len(indexes), batch_size):
        batch_indexes = indexes[offset : offset + batch_size]
        sources = []
        for idx in batch_indexes:
            tokens = tokenizer.encode(cleaned[idx]).tokens[:120]
            sources.append(tokens + ["</s>"])
        outputs = translator.translate_batch(sources, beam_size=2, max_decoding_length=256)
        for idx, output in zip(batch_indexes, outputs):
            token_ids = [tokenizer.token_to_id(token) or 0 for token in output.hypotheses[0]]
            results[idx] = tokenizer.decode(token_ids, skip_special_tokens=True).strip()
    return results


def _distribute_words(text: str, start: float, end: float) -> list[dict]:
    tokens = [token for token in re.split(r"\s+", text.strip()) if token]
    if not tokens:
        return []
    weights = [max(1, len(re.sub(r"[^\w\u0900-\u097F]", "", token))) for token in tokens]
    total = float(sum(weights))
    span = max(0.12, end - start)
    cursor = start
    words: list[dict] = []
    for idx, (token, weight) in enumerate(zip(tokens, weights)):
        word_end = end if idx == len(tokens) - 1 else cursor + span * (weight / total)
        words.append(
            {
                "start": round(cursor, 3),
                "end": round(max(cursor + 0.04, word_end), 3),
                "word": token,
                "probability": 0.75,
            }
        )
        cursor = word_end
    return words


def apply_caption_language(
    segments: list[dict],
    source_language: str | None,
    target: str,
    models_dir: str | None = None,
    emit=None,
) -> tuple[list[dict], str]:
    """Return word-timed segments in the requested caption language.

    Expected input is either the original speech transcript or, for non-Hindi targets,
    the English translation pass. Returns (segments, method).
    """
    if target == "english":
        return segments, "whisper-translate"

    if source_language == "hi":
        if target == "hinglish":
            for seg in segments:
                for word in seg.get("words", []):
                    word["word"] = to_hinglish(word.get("word", ""))
                seg["text"] = to_hinglish(seg.get("text", ""))
            return segments, "devanagari-transliteration"
        return segments, "source-hindi"

    texts = [seg.get("text", "") for seg in segments]
    if emit:
        emit({"type": "status", "message": f"Writing {target} captions with the local translation model…"})
    hindi = translate_to_hindi(texts, models_dir, emit)
    translated: list[dict] = []
    for seg, hi_text in zip(segments, hindi):
        text = hi_text or seg.get("text", "")
        start = float(seg.get("start", 0.0))
        end = float(seg.get("end", start + 0.05))
        translated.append(
            {
                "start": round(start, 3),
                "end": round(max(start + 0.05, end), 3),
                "text": text,
                "words": _distribute_words(text, start, max(start + 0.05, end)),
            }
        )
    if target == "hinglish":
        for seg in translated:
            for word in seg["words"]:
                word["word"] = to_hinglish(word["word"])
            seg["text"] = to_hinglish(seg["text"])
        return translated, "local-translation+transliteration"
    return translated, "local-translation"
