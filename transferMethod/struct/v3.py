"""Sky Music Nightly v3 little-endian hex nibble layer bitmask codec.

Each hex character encodes 4 layers (LSB first):
- nibble 0 -> layers 0..3
- nibble 1 -> layers 4..7
- nibble k -> layers 4*k .. 4*k + 3
"""

from __future__ import annotations

from typing import Iterable


def _validate_layer_idx(layer_idx: int) -> int:
    if isinstance(layer_idx, bool) or not isinstance(layer_idx, int):
        raise TypeError(f"Layer index must be int, got {type(layer_idx).__name__}")
    if layer_idx < 0:
        raise ValueError(f"Invalid negative layer index: {layer_idx}")
    return layer_idx


def encode_v3_layers(layer_indices: Iterable[int]) -> str:
    """Encode a collection of 0-based layer indices into a v3 little-endian hex mask."""
    validated = sorted({_validate_layer_idx(idx) for idx in layer_indices})
    if not validated:
        return "0"
    chunks = [0] * (validated[-1] // 4 + 1)
    for idx in validated:
        chunks[idx // 4] |= 1 << (idx % 4)
    return "".join(f"{val:x}" for val in chunks)


def has_layer_in_v3_mask(mask_hex: str, layer_idx: int) -> bool:
    """Check whether 0-based `layer_idx` is enabled in v3 hex bitmask `mask_hex`."""
    _validate_layer_idx(layer_idx)
    if not isinstance(mask_hex, str):
        raise TypeError(f"mask_hex must be str, got {type(mask_hex).__name__}")
    if not mask_hex:
        return False
    ci = layer_idx // 4
    if ci >= len(mask_hex):
        return False
    nibble_val = int(mask_hex[ci], 16)
    return bool(nibble_val & (1 << (layer_idx % 4)))


def decode_v3_mask(mask_hex: str) -> list[int]:
    """Decode a v3 little-endian hex mask string into sorted 0-based layer indices."""
    if not isinstance(mask_hex, str):
        raise TypeError(f"mask_hex must be str, got {type(mask_hex).__name__}")
    if not mask_hex:
        return []
    layers: list[int] = []
    for ci, ch in enumerate(mask_hex):
        val = int(ch, 16)
        for bit in range(4):
            if val & (1 << bit):
                layers.append(ci * 4 + bit)
    return layers


def count_v3_bits(columns: list) -> int:
    """Count total active (column, key, layer) note events encoded in v3 `columns`."""
    total = 0
    for col in columns:
        if not isinstance(col, list) or len(col) < 2 or not isinstance(col[1], list):
            continue
        for entry in col[1]:
            if not isinstance(entry, list) or len(entry) < 2:
                continue
            mask = entry[1]
            if isinstance(mask, str):
                total += len(decode_v3_mask(mask))
            elif isinstance(mask, int) and not isinstance(mask, bool) and mask >= 0:
                total += mask.bit_count()
    return total


if __name__ == "__main__":
    assert encode_v3_layers([]) == "0"
    assert encode_v3_layers([0]) == "1"
    assert encode_v3_layers([0, 1]) == "3"
    assert encode_v3_layers([4, 0, 7]) == "19"
    assert decode_v3_mask("19") == [0, 4, 7]
    assert has_layer_in_v3_mask("19", 7) is True
    assert has_layer_in_v3_mask("19", 6) is False
    print("v3.py self-test OK")
