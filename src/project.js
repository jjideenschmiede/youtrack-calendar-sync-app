const common = require('./common');
const planning = require('./planning');

function config(ctx) {
  const project = common.readMapping(ctx.project);
  return {
    fields: project.fields,
    mapping: project.mapping,
    detected: project.detected,
    saved: project.saved,
    confidential: project.confidential
  };
}

function plan(ctx) {
  const user = common.requireUser(ctx.currentUser);
  return {issues: planning.projectIssues(ctx.project, user, planning.MAX_PLANNED_ISSUES)};
}

exports.httpHandler = {
  endpoints: [
    {
      scope: 'project',
      method: 'GET',
      path: 'plan',
      handle: (ctx) => {
        common.respond(ctx, () => plan(ctx));
      }
    },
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
