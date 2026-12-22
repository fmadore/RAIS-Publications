// The parts of ECharts the pages use: bars and scatter on a grid. The full
// build is twice the size. Bundled by `npm run vendor:echarts`.
import { use, init } from 'echarts/core';
import { BarChart, ScatterChart } from 'echarts/charts';
import {
    AriaComponent, DataZoomInsideComponent, GridComponent, LegendPlainComponent, TooltipComponent
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

use([
    BarChart, ScatterChart,
    AriaComponent, DataZoomInsideComponent, GridComponent, LegendPlainComponent, TooltipComponent,
    CanvasRenderer
]);
window.echarts = { init };
