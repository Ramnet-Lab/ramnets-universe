// The models Mars talks with. All Apache 2.0 or MIT, fetched from the Hugging Face hub on first use ( never bundled ) and kept by
// the browser's cache afterwards. Sizes are the ONNX files downloaded ( plus a few MB of tokenizer and config ).
// SmolLM2-360M-Instruct, 4-bit weights with 32-bit activations ( q4, 388 MB ): on WebGPU about 14 tokens/s with the black hole still
// at 60 fps in testing; the same files run on the CPU ( wasm ) where WebGPU is missing, slowly ( about 1 token/s single-threaded ).
// Measured and set aside: Qwen2.5-0.5B-Instruct q4f16 ( 490 MB ) garbled its answers on WebGPU ( and took the black hole from 60 to
// 24 fps ) and ran at about 1 token/s on wasm; its q4 files are 786 MB.
// ?marsllm=<variant> picks another, for testing.
const SMOL = 'HuggingFaceTB/SmolLM2-360M-Instruct';
export const VARIANTS = {
	smol: { id: SMOL, dtype: 'q4', device: 'auto', bytes: 388e6 + 4e6 },
	'smol-wasm': { id: SMOL, dtype: 'q4', device: 'wasm', bytes: 388e6 + 4e6 },
};
export const DEFAULT = 'smol';

export const STT = { id: 'onnx-community/whisper-base.en', dtype: 'q8', bytes: 23e6 + 54e6 + 3e6 };

export function pickModel( want ) {

	return VARIANTS[ want ] || VARIANTS[ DEFAULT ];

}
