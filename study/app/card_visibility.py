"""Read the chapter thresholds shared by study practice and card generation."""
from pathlib import Path

import yaml

CHAPTER_IDS = tuple(f'hb-c{i:02d}' for i in range(1, 13))


def read_thresholds(data_dir: Path) -> dict[str, int]:
    thresholds = yaml.safe_load((data_dir / 'visibility-thresholds.yaml').read_text(encoding='utf-8'))
    if not isinstance(thresholds, dict) or set(thresholds) != set(CHAPTER_IDS):
        raise ValueError('Expected one visibility threshold for each Homebrew chapter')
    for chapter, minimum in thresholds.items():
        if type(minimum) is not int or not 0 <= minimum <= 61:
            raise ValueError(f'{chapter}: visibility threshold must be an integer from 0 to 61')
    return thresholds
