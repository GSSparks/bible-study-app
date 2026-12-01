import { describe, it, expect } from 'vitest';
import { versePreviewText } from '../../utils/versePreviewText.mjs';

describe('versePreviewText', () => {
  it('removes cross-reference markers and their contents', () => {
    expect(versePreviewText('In the <sup class="xref-marker" data-refs="Gen.1.1">a</sup>beginning')).toBe('In the beginning');
  });
  it('removes footnote markers and their contents', () => {
    expect(versePreviewText('God<sup class="footnote-marker" data-note="note">1</sup> created')).toBe('God created');
  });
  it('preserves Scripture words and decodes entities', () => {
    expect(versePreviewText('<i>He</i> said, &ldquo;Go.&rdquo;')).toBe('He said, “Go.”');
  });
  it('excludes non-content elements and normalizes whitespace', () => {
    expect(versePreviewText('  First <script>bad()</script><style>bad</style><template>bad</template>  second  ')).toBe('First second');
  });
  it('handles missing and non-string content', () => {
    expect(versePreviewText(null)).toBe('');
    expect(versePreviewText(undefined)).toBe('');
  });
});
