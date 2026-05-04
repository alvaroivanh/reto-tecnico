'use strict';

function validate(schema, source = 'body') {
    return (req, res, next) => {
        const data = req[source];
        const { error, value } = schema.validate(data, { abortEarly: false, stripUnknown: true });
        if (error) {
            const err = new Error('validation_failed');
            err.status = 400;
            err.code = 'validation_failed';
            err.details = error.details.map((d) => d.message);
            return next(err);
        }
        req[source] = value;
        next();
    };
}

module.exports = validate;
