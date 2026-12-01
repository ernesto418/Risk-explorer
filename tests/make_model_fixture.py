#!/usr/bin/env python3
"""Generates a tiny, fictional stand-in for the MiniLisa search model (multilingual-e5-small) for the automated tests.

    python3 tests/make_model_fixture.py        (needs: pip install onnx tokenizers numpy openpyxl)

Writes tests/fixtures/models/busqueda/ with the same file names and inputs/outputs as the real model:
model_quantized.onnx (input_ids, attention_mask, token_type_ids -> last_hidden_state), tokenizer.json (WordPiece),
tokenizer_config.json, config.json, special_tokens_map.json. The "model" only looks up one fixed pseudo-random vector
per word (seeded by the word), so texts that share words get similar vectors; it carries no real meaning and is a few
hundred KB. The vocabulary is taken from the fictional sample workbook. The real model is never needed by the tests
(the engine file, ort-wasm-simd-threaded.asyncify.wasm, is fetched by tests/run.cjs into tests/.cache).
"""
import json, os, re, zlib
import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
from openpyxl import load_workbook
from tokenizers import Tokenizer, models, normalizers, pre_tokenizers, processors

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'fixtures', 'models', 'busqueda')
SAMPLE = os.path.join(HERE, 'fixtures', 'sample.xlsx')
DIMS = 32
SPECIAL = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]']

def words():
    wb = load_workbook(SAMPLE, read_only=True, data_only=True)
    out = set()
    for ws in wb.worksheets:
        for row in ws.iter_rows(values_only=True):
            for v in row:
                if isinstance(v, str):
                    out.update(w for w in re.findall(r'[^\W_]+', v.lower()) if w)
    return sorted(out)

def vector(token):
    if token in SPECIAL:
        return np.zeros(DIMS, dtype=np.float32)
    rng = np.random.default_rng(zlib.crc32(token.encode('utf-8')))
    return rng.standard_normal(DIMS).astype(np.float32)

def main():
    os.makedirs(OUT, exist_ok=True)
    vocab = SPECIAL + [w for w in words() if w not in SPECIAL]
    ids = {t: i for i, t in enumerate(vocab)}
    tok = Tokenizer(models.WordPiece(vocab=ids, unk_token='[UNK]', max_input_chars_per_word=100))
    tok.normalizer = normalizers.BertNormalizer(clean_text=True, handle_chinese_chars=True, strip_accents=True, lowercase=True)
    tok.pre_tokenizer = pre_tokenizers.BertPreTokenizer()
    tok.post_processor = processors.TemplateProcessing(single='[CLS] $A [SEP]', pair='[CLS] $A [SEP] $B:1 [SEP]:1',
                                                       special_tokens=[('[CLS]', ids['[CLS]']), ('[SEP]', ids['[SEP]'])])
    tok.save(os.path.join(OUT, 'tokenizer.json'))
    table = np.stack([vector(t) for t in vocab])
    nodes = [
        helper.make_node('Gather', ['embeddings', 'input_ids'], ['emb'], axis=0),
        helper.make_node('Cast', ['attention_mask'], ['maskf'], to=TensorProto.FLOAT),
        helper.make_node('Unsqueeze', ['maskf', 'axis'], ['mask3']),
        helper.make_node('Cast', ['token_type_ids'], ['typef'], to=TensorProto.FLOAT),
        helper.make_node('Unsqueeze', ['typef', 'axis'], ['type3']),
        helper.make_node('Mul', ['type3', 'zero'], ['type0']),
        helper.make_node('Mul', ['emb', 'mask3'], ['masked']),
        helper.make_node('Add', ['masked', 'type0'], ['last_hidden_state']),
    ]
    dyn = ['batch', 'sequence']
    graph = helper.make_graph(nodes, 'tiny-e5-fixture',
        [helper.make_tensor_value_info(n, TensorProto.INT64, dyn) for n in ('input_ids', 'attention_mask', 'token_type_ids')],
        [helper.make_tensor_value_info('last_hidden_state', TensorProto.FLOAT, dyn + [DIMS])],
        [numpy_helper.from_array(table, 'embeddings'), numpy_helper.from_array(np.array([-1], dtype=np.int64), 'axis'),
         numpy_helper.from_array(np.array(0, dtype=np.float32), 'zero')])
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid('', 17)], producer_name='risk-explorer-tests')
    model.ir_version = 8
    onnx.checker.check_model(model)
    onnx.save(model, os.path.join(OUT, 'model_quantized.onnx'))
    sp = {'cls_token': '[CLS]', 'sep_token': '[SEP]', 'pad_token': '[PAD]', 'unk_token': '[UNK]', 'mask_token': '[MASK]'}
    with open(os.path.join(OUT, 'special_tokens_map.json'), 'w') as f: json.dump(sp, f, indent=2)
    with open(os.path.join(OUT, 'tokenizer_config.json'), 'w') as f:
        json.dump({'tokenizer_class': 'BertTokenizer', 'do_lower_case': True, 'model_max_length': 512, **sp}, f, indent=2)
    with open(os.path.join(OUT, 'config.json'), 'w') as f:
        json.dump({'model_type': 'bert', 'architectures': ['BertModel'], 'hidden_size': DIMS, 'num_attention_heads': 1, 'num_hidden_layers': 1,
                   'intermediate_size': DIMS, 'vocab_size': len(vocab), 'max_position_embeddings': 512, 'type_vocab_size': 2,
                   '_comment': 'Fictional test fixture (tests/make_model_fixture.py), not a real language model.'}, f, indent=2)
    print('wrote', OUT, '-', len(vocab), 'tokens,', DIMS, 'dimensions')

if __name__ == '__main__':
    main()
