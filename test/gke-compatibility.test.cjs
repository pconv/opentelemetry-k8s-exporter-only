const assert = require('node:assert/strict');
const {hostname} = require('node:os');
const {test} = require('node:test');
const {ValueType} = require('@opentelemetry/api');
const {resourceFromAttributes} = require('@opentelemetry/resources');
const {DataPointType} = require('@opentelemetry/sdk-metrics');
const {MetricExporter} = require('../build/src');

const metrics = [
  ['connections', 'mqtt', '1'],
  ['connections', 'http', '1'],
  ['connections', 'ws', '1'],
  ['traffic', 'group', 'by'],
  ['latency', 'group', 'ms'],
];

for (const [section, name, unit] of metrics) {
  test(`preserves the Cloud Monitoring metric for ${section}/${name}`, async () => {
    const prefix = `custom.googleapis.com/opencensus/${section}`;
    const type = `${prefix}/${name}`;
    const taskId = `nodejs-${process.pid}@${hostname() || 'localhost'}`;
    const exporter = new MetricExporter({prefix, projectId: 'fixture-project'});
    let descriptor;
    let timeSeries;
    exporter._authorize = async () => ({});
    exporter._monitoring = {
      projects: {
        metricDescriptors: {
          get: async () => { throw new Error('No existing descriptor'); },
          create: async ({requestBody}) => { descriptor = requestBody; },
        },
        timeSeries: {
          create: async ({requestBody}) => { timeSeries = requestBody.timeSeries[0]; },
        },
      },
    };
    const kind = section === 'latency' ? 'GAUGE' : 'CUMULATIVE';
    const result = await new Promise(resolve => exporter.export({
      resource: resourceFromAttributes({
        'k8s.cluster.name': 'fixture-cluster',
        'k8s.container.name': 'fixture-container',
        'k8s.namespace.name': 'fixture-namespace',
        'k8s.pod.name': 'fixture-pod',
        'cloud.availability_zone': 'fixture-location',
      }),
      scopeMetrics: [{metrics: [{
        descriptor: {name, valueType: ValueType.INT, unit},
        dataPointType: DataPointType.SUM,
        isMonotonic: section !== 'latency',
        dataPoints: [{attributes: {tenant: 'fixture'}, value: 7, startTime: [11, 0], endTime: [12, 0]}],
      }]}],
    }, resolve));

    assert.equal(result.code, 0, result.error?.message);
    assert.equal(descriptor.type, type);
    assert.equal(descriptor.displayName, type);
    assert.ok(descriptor.labels.some(label => label.key === 'opentelemetry_task'));
    assert.deepEqual(timeSeries.metric, {type, labels: {tenant: 'fixture', opentelemetry_task: taskId}});
    assert.equal(timeSeries.metricKind, kind);
    assert.equal(timeSeries.valueType, 'INT64');
    assert.deepEqual(timeSeries.resource, {
      type: 'k8s_container',
      labels: {
        project_id: 'fixture-project', location: 'fixture-location', cluster_name: 'fixture-cluster',
        namespace_name: 'fixture-namespace', pod_name: 'fixture-pod', container_name: 'fixture-container',
      },
    });
  });
}
