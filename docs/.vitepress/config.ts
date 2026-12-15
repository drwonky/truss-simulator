import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'Truss Simulator',
  description: 'An interactive, browser-based simulator for residential roof trusses. Educational tool, not for construction.',
  cleanUrls: true,
  themeConfig: {
    nav: [
      { text: 'Guide', link: '/guide/getting-started' },
      { text: 'Engineering Reference', link: '/reference/element-model' },
      { text: 'Data', link: '/data/lumber' },
      { text: 'Developers', link: '/developers/architecture' },
    ],
    sidebar: {
      '/guide/': [
        {
          text: 'Guide',
          items: [
            { text: 'Getting started', link: '/guide/getting-started' },
            { text: 'Choosing a template', link: '/guide/templates' },
            { text: 'Describing a truss', link: '/guide/describing-a-truss' },
            { text: 'Node language', link: '/guide/node-language' },
            { text: 'Supports', link: '/guide/supports' },
            { text: 'Connections', link: '/guide/connections' },
            { text: 'Steel trusses', link: '/guide/steel' },
            { text: 'Loads and presets', link: '/guide/loads' },
            { text: 'Solar panels', link: '/guide/solar' },
            { text: 'Reading results', link: '/guide/results' },
            { text: 'Checks: does it hold?', link: '/guide/checks' },
            { text: 'Walls & Beams', link: '/guide/walls' },
            { text: 'Lateral system (wind and seismic)', link: '/guide/lateral' },
            { text: 'Foundation', link: '/guide/foundation' },
            { text: 'Controls', link: '/guide/controls' },
            { text: 'Design report (PDF, JSON)', link: '/guide/report' },
            { text: 'Saving and sharing', link: '/guide/saving-sharing' },
            { text: 'Limitations', link: '/guide/limitations' },
            { text: 'FAQ', link: '/guide/faq' },
          ],
        },
      ],
      '/reference/': [
        {
          text: 'Engineering Reference',
          items: [
            { text: 'Element model', link: '/reference/element-model' },
            { text: 'Loads and combinations', link: '/reference/loads-and-combinations' },
            { text: 'Wind and seismic loads', link: '/reference/wind-seismic' },
            { text: 'Design checks', link: '/reference/design-checks' },
            { text: 'Plate checks', link: '/reference/plate-checks' },
            { text: 'Steel checks', link: '/reference/steel-checks' },
            { text: 'Walls and beams', link: '/reference/walls' },
            { text: 'Lateral checks', link: '/reference/lateral-checks' },
            { text: 'Foundation checks', link: '/reference/foundation-checks' },
            { text: 'Connectors to the foundation', link: '/reference/connectors' },
            { text: 'Base plates and anchors', link: '/reference/base-plates' },
            { text: 'Data sources', link: '/reference/data-sources' },
            { text: 'Verification', link: '/reference/verification' },
          ],
        },
      ],
      '/data/': [
        {
          text: 'Data Reference',
          items: [
            { text: 'Lumber', link: '/data/lumber' },
            { text: 'Plates', link: '/data/plates' },
            { text: 'Snow regions', link: '/data/snow-regions' },
            { text: 'Updating for new code editions', link: '/data/updating-for-new-code-editions' },
          ],
        },
      ],
      '/developers/': [
        {
          text: 'Developer Guide',
          items: [
            { text: 'Architecture', link: '/developers/architecture' },
            { text: 'Build and test', link: '/developers/build-and-test' },
            { text: 'Coding standards', link: '/developers/coding-standards' },
            { text: 'Saved-file format', link: '/developers/file-format' },
            { text: 'Changelog', link: '/developers/changelog' },
          ],
        },
        {
          text: 'Extending',
          items: [
            { text: 'Truss templates', link: '/developers/extending/templates' },
            { text: 'Lumber species', link: '/developers/extending/lumber' },
            { text: 'Plate products', link: '/developers/extending/plates' },
            { text: 'Load types', link: '/developers/extending/load-types' },
            { text: 'Connection types', link: '/developers/extending/connections' },
            { text: 'Design checks', link: '/developers/extending/design-checks' },
            { text: 'Visualization modes', link: '/developers/extending/viz-modes' },
            { text: 'Load providers', link: '/developers/extending/load-providers' },
          ],
        },
      ],
    },
    search: {
      provider: 'local',
    },
  },
})
