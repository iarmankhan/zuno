import { defineZunoTsup } from '@zuno-ai/build-config/tsup';

export default defineZunoTsup({ entry: ['src/index.ts', 'src/interface/index.ts'] });
