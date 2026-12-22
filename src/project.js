const common = require('./common');

function config(ctx) {
  const project = common.readMapping(ctx.project);
  return {
    fields: project.fields,
    mapping: project.mapping,
    detected: project.detected,
    saved: project.saved
  };
}

exports.httpHandler = {
  endpoints: [
    {
      scope: 'project',
      method: 'GET',
      path: 'config',
      permissions: ['UPDATE_PROJECT'],
      handle: (ctx) => {
        common.respond(ctx, () => config(ctx));
      }
    },
    {
      scope: 'project',
      method: 'POST',
      path: 'config',
      permissions: ['UPDATE_PROJECT'],
      handle: (ctx) => {
        common.respond(ctx, () => {
          common.saveMapping(ctx.project, common.requestBody(ctx));
          return config(ctx);
        });
      }
    }
  ]
};
