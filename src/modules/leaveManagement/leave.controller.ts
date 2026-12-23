import type { Context } from "hono";
import Leave from "./leave.model";
import { EmployeeId } from "../user/employeeId.model";
import { User } from "../user/user.model";




// POST /leave/apply
export const applyLeave = async (c: Context) => {
  try {
    const body = await c.req.json();

    const { userId, employeeId, fromDate, toDate, leaveType, status, reason, name } = body;

    // ✅ validation
    if (!fromDate || !toDate) {
      return c.json(
        { message: "fromDate and toDate are required" },
        400
      );
    }

    const finalLeaveType = leaveType || "Casual";

    let user;

    // ✅ Case 1: userId provided
    if (userId) {
      user = await User.findById(userId).lean();

      if (!user) {
        return c.json({ message: "User not found" }, 404);
      }
    }

    // ✅ Case 2: employeeId provided
    else if (employeeId) {
      const employee = await EmployeeId.findOne({ employeeId }).lean();

      if (!employee) {
        return c.json({ message: "Employee not found" }, 404);
      }

      user = await User.findOne({
        employeeObjId: employee._id,
      }).lean();

      if (!user) {
        return c.json({ message: "User not found" }, 404);
      }
    }

    // ❌ Neither provided
    else {
      return c.json(
        { message: "userId or employeeId is required" },
        400
      );
    }

    // 📅 Date validation
    const start = new Date(fromDate);
    const end = new Date(toDate);

    if (start > end) {
      return c.json(
        { message: "fromDate cannot be greater than toDate" },
        400
      );
    }

    const totalDays =
      Math.floor(
        (end.getTime() - start.getTime()) /
          (1000 * 60 * 60 * 24)
      ) + 1;

    // ✅ Create leave
    const leave = await Leave.create({
      userId: user._id,
      companyId: user.companyId,
      fromDate: start,
      toDate: end,
      totalDays,
      leaveType: finalLeaveType,
      reason,
      name,
      status: status || "Pending",
    });

    return c.json(
      {
        success: true,
        message: "Leave applied successfully",
        data: leave,
      },
      201
    );
  } catch (error: any) {
    return c.json({ message: error.message }, 500);
  }
};


// GET /leave
export const getLeaves = async (c: Context) => {
  try {
    const status = c.req.query("status");
    const month = c.req.query("month");
    const year = c.req.query("year");
    const companyId = c.get("companyId");

    const filter: any = {};

    if (status) {
      filter.status = status; // must be "Pending" | "Approved" | "Rejected"
    }

    if (companyId) {
      filter.companyId = companyId;
    }

    // 📅 Date filter
    if (month && year) {
      const startDate = new Date(Number(year), Number(month) - 1, 1);
      const endDate = new Date(Number(year), Number(month), 1);

      filter.createdAt = {
        $gte: startDate,
        $lt: endDate,
      };
    } else if (year) {
      const startDate = new Date(Number(year), 0, 1);
      const endDate = new Date(Number(year) + 1, 0, 1);

      filter.createdAt = {
        $gte: startDate,
        $lt: endDate,
      };
    }

    // 📦 Data
    const leaves = await Leave.find(filter)
      .populate({
        path: "userId",
        select: "name email uniqueId otherName department department departmentId",
        populate: {
          path: "departmentId",
          select: "name"
        }
      })
      .sort({ createdAt: -1 })
      .lean();

    // 📊 Aggregation
    const stats = await Leave.aggregate([
      { $match: filter },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
        },
      },
    ]);

    // ✅ Use exact enum keys
    const counts: any = {
      total: 0,
      Pending: 0,
      Approved: 0,
      Rejected: 0,
    };

    stats.forEach((item) => {
      counts[item._id] = item.count; // matches "Pending", etc.
      counts.total += item.count;
    });

    return c.json(
      {
        success: true,
        data: leaves,
        counts,
      },
      200
    );
  } catch (error: any) {
    return c.json({ message: error.message }, 500);
  }
};

//  Get /leave by usetr Id

const parseUTCDateBoundary = (dateStr: string, endOfDay: boolean): Date | null => {
  const trimmed = dateStr.trim().split("T")[0] ?? "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return endOfDay
        ? new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999))
        : new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
    }
  }
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return null;
  return endOfDay
    ? new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate(), 23, 59, 59, 999))
    : new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate(), 0, 0, 0, 0));
};

// GET /leave/by-user?userId=xxx&year=2026&month=4&months=2 (or startDate & endDate)
export const getLeavesByUserId = async (c: Context) => {
  try {
    const userId = c.req.query("userId");
    const yearParam = c.req.query("year");
    const monthParam = c.req.query("month");
    const monthsParam = c.req.query("months");
    const startDateQuery = c.req.query("startDate");
    const endDateQuery = c.req.query("endDate");

    // ✅ validation
    if (!userId) {
      return c.json({ message: "userId is required" }, 400);
    }

    const filter: any = { userId };

    if (startDateQuery && endDateQuery) {
      const parsedStart = parseUTCDateBoundary(startDateQuery, false);
      const parsedEnd = parseUTCDateBoundary(endDateQuery, true);
      if (!parsedStart || !parsedEnd) {
        return c.json({ message: "Invalid startDate or endDate" }, 400);
      }
      const startDate =
        parsedStart <= parsedEnd
          ? parsedStart
          : new Date(
              Date.UTC(
                parsedEnd.getUTCFullYear(),
                parsedEnd.getUTCMonth(),
                parsedEnd.getUTCDate(),
                0,
                0,
                0,
                0,
              ),
            );
      const endDate =
        parsedStart <= parsedEnd
          ? parsedEnd
          : new Date(
              Date.UTC(
                parsedStart.getUTCFullYear(),
                parsedStart.getUTCMonth(),
                parsedStart.getUTCDate(),
                23,
                59,
                59,
                999,
              ),
            );
      filter.fromDate = { $lte: endDate };
      filter.toDate = { $gte: startDate };
    } else if (yearParam && monthParam) {
      const year = parseInt(yearParam, 10);
      const month = parseInt(monthParam, 10);
      const monthsCount = Math.min(Math.max(parseInt(monthsParam || "1", 10) || 1, 1), 12);

      if (!year || !month || month < 1 || month > 12) {
        return c.json({ message: "Valid year and month (1-12) are required" }, 400);
      }

      const startDate = new Date(Date.UTC(year, month - monthsCount, 1, 0, 0, 0, 0));
      const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

      filter.fromDate = { $lte: endDate };
      filter.toDate = { $gte: startDate };
    } else if (yearParam) {
      const year = parseInt(yearParam, 10);
      if (!year) {
        return c.json({ message: "Valid year is required" }, 400);
      }
      const startDate = new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0));
      const endDate = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

      filter.fromDate = { $lte: endDate };
      filter.toDate = { $gte: startDate };
    }

    // ✅ find leaves overlapping this range
    const leaves = await Leave.find(filter)
      .sort({ fromDate: 1 })
      .lean();

    const counts = {
      total: leaves.length,
      Pending: 0,
      Approved: 0,
      Rejected: 0,
      totalDays: 0,
    };

    leaves.forEach((leave: any) => {
      if (leave.status === "Pending") counts.Pending++;
      else if (leave.status === "Approved") counts.Approved++;
      else if (leave.status === "Rejected") counts.Rejected++;
      if (leave.status !== "Rejected") {
        counts.totalDays += Number(leave.totalDays || 0);
      }
    });

    return c.json(
      {
        success: true,
        data: leaves,
        total: leaves.length,
        counts,
      },
      200
    );
  } catch (error: any) {
    return c.json(
      {
        success: false,
        message: error.message || "Failed to fetch leaves"
      },
      500
    );
  }
};


// PUT /leave/update-status/:id
export const updateLeaveStatus = async (c: Context) => {
  try {
    const id = c.req.param("id");
    const body = await c.req.json();

    const { status, isPaid, rejectionReason } = body;

    const user = c.get("user");

    if (!["Approved", "Rejected"].includes(status)) {
      return c.json({ message: "Invalid status" }, 400);
    }

    const leave = await Leave.findById(id);

    if (!leave) {
      return c.json({ message: "Leave not found" }, 404);
    }

    leave.status = status;
    leave.isPaid = isPaid ?? false;
    leave.approvedBy = user.id;
    leave.approvedAt = new Date();

    if (status === "Rejected") {
      leave.rejectionReason = rejectionReason;
    }

    await leave.save();

    return c.json({
      success: true,
      message: `Leave ${status}`,
      data: leave,
    });
  } catch (error: any) {
    return c.json({ message: error.message }, 500);
  }
};