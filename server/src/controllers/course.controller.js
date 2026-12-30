/**
 * Premium Courses Controller (/api/courses)
 * Strictly enforces subscription tier & courseAccess entitlement on backend
 */
const { Course } = require('../models/Course');
const Video = require('../models/Video');
const { ApiResponse } = require('../utils/apiResponse');
const { ApiError } = require('../utils/apiError');
const { evaluateCourseAccess } = require('../services/entitlement.service');

/**
 * GET /api/courses
 */
const listCourses = async (req, res, next) => {
  try {
    const courses = await Course.find({ isPublished: true })
      .populate('instructor', 'name username avatar')
      .populate('channel', 'name handle avatar')
      .sort({ createdAt: -1 })
      .lean();

    const enriched = await Promise.all(
      courses.map(async (c) => {
        const access = await evaluateCourseAccess({ user: req.user || null, course: c });
        return {
          ...c,
          hasAccess: access.allowed,
          accessReason: access.reason,
          videoCount: Array.isArray(c.videos) ? c.videos.length : 0
        };
      })
    );

    return res.status(200).json(
      ApiResponse.success({ courses: enriched }, 'Courses retrieved successfully.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/courses/:courseId
 */
const getCourseDetail = async (req, res, next) => {
  try {
    const course = await Course.findById(req.params.courseId)
      .populate('instructor', 'name username avatar')
      .populate('channel', 'name handle avatar')
      .lean();

    if (!course) {
      return next(new ApiError(404, 'Course not found.'));
    }

    const access = await evaluateCourseAccess({ user: req.user || null, course });
    if (!access.allowed) {
      return next(
        new ApiError(req.user ? 403 : 401, access.reason, [
          {
            code: 'COURSE_ACCESS_REQUIRED',
            requiredTier: access.requiredTier,
            effectiveTier: access.effectiveTier
          }
        ])
      );
    }

    const isInstructorOrAdmin =
      req.user &&
      (course.instructor?._id?.toString() === req.user._id.toString() ||
        course.instructor?.toString() === req.user._id.toString() ||
        ['admin', 'super_admin'].includes(req.user.role));

    const videoQuery = {
      _id: { $in: course.videos || [] },
      moderationStatus: { $ne: 'removed' }
    };
    if (!isInstructorOrAdmin) {
      videoQuery.visibility = { $ne: 'private' };
    }

    const videos = await Video.find(videoQuery)
      .select('title thumbnailUrl duration resolution visibility requiredTier')
      .lean();

    return res.status(200).json(
      ApiResponse.success({ course, videos, access }, 'Course content unlocked.')
    );
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/courses
 */
const createCourse = async (req, res, next) => {
  try {
    const {
      title,
      description = '',
      thumbnailUrl = '',
      category = 'Education',
      requiredTier = 'silver',
      videos = [],
      estimatedDurationMinutes = 60
    } = req.body;

    if (!title || !String(title).trim()) {
      return next(new ApiError(400, 'Course title is required.'));
    }

    const slug = `${String(title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')}-${Date.now().toString(36)}`;

    let ownedVideoIds = [];
    if (Array.isArray(videos) && videos.length > 0) {
      ownedVideoIds = await Video.find({
        _id: { $in: videos },
        owner: req.user._id
      }).distinct('_id');
    }

    const course = await Course.create({
      title: String(title).trim(),
      slug,
      description,
      thumbnailUrl,
      category,
      instructor: req.user._id,
      channel: req.user.channel || null,
      requiredTier,
      videos: ownedVideoIds,
      estimatedDurationMinutes: Number(estimatedDurationMinutes) || 60
    });

    if (ownedVideoIds.length > 0) {
      await Video.updateMany(
        { _id: { $in: ownedVideoIds }, owner: req.user._id },
        { $set: { course: course._id, requiredTier, isPremium: true } }
      );
    }

    return res.status(201).json(
      ApiResponse.created(course, 'Course created successfully.')
    );
  } catch (err) {
    next(err);
  }
};

module.exports = {
  listCourses,
  getCourseDetail,
  createCourse
};
