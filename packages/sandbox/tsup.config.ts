import { defineZunoTsup } from '@zuno/build-config/tsup';

export default defineZunoTsup({ entry: ['src/index.ts', 'src/interface/index.ts'] });
